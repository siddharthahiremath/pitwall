import SwiftUI
import UserNotifications

/// One race from /api/schedule. Times are epoch seconds on the server's clock, and estimates until a session starts.
struct Race: Decodable {
    let raceId: String
    let qualiAt: Double
    let startAt: Double?
    let state: String?
    let type: String
    let name: String?

    var title: String { name ?? "\(type.capitalized) track" }
}

/// The live phase and the next race, for the menu bar, the alerts and the timing of updates.
@MainActor
final class Sessions: ObservableObject {
    static let shared = Sessions()
    static let qualifyingAlerts = "alertBeforeQualifying"
    static let lightsAlerts = "alertBeforeLightsOut"

    @Published private(set) var phase: String?
    @Published private(set) var live: Race?
    @Published private(set) var next: Race?
    private var races: [Race] = []
    private var skew = 0.0   // server clock minus this Mac's
    private var api: URL?
    private var planned: [String: Date] = [:]
    private var alerted: Set<String> = []

    /// Qualifying, the grid and the race run on track. Results and breaks don't.
    var onTrack: Bool { ["quali", "grid", "race"].contains(phase) }

    var headline: String {
        switch phase {
        case "quali": return "Qualifying"
        case "grid": return "Grid"
        case "race": return "Race"
        default:
            guard let next else { return "" }
            return "Quali \(max(0, Int((date(next.qualiAt).timeIntervalSinceNow / 60).rounded(.up))))m"
        }
    }

    func date(_ serverTime: Double) -> Date { Date(timeIntervalSince1970: serverTime - skew) }

    func run() async {
        while true {
            await refresh()
            try? await Task.sleep(for: .seconds(60))
        }
    }

    func refresh() async {
        struct Schedule: Decodable {
            let now: Double
            let phase: String?
            let races: [Race]
        }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        guard let base = await server(),
              let (body, _) = try? await URLSession.shared.data(from: base.appendingPathComponent("api/schedule")),
              let schedule = try? decoder.decode(Schedule.self, from: body)
        else {
            api = nil   // the race server can move: read the site's config again next time
            return
        }
        skew = schedule.now - Date().timeIntervalSince1970
        races = schedule.races
        phase = schedule.phase
        live = races.first { $0.state == "live" }
        next = races.filter { $0.qualiAt > schedule.now }.min { $0.qualiAt < $1.qualiAt }
        await planAlerts()
    }

    /// The site's config.js names the race server, or leaves it empty when the site serves its own API.
    private func server() async -> URL? {
        if let api { return api }
        guard let (body, _) = try? await URLSession.shared.data(from: site.appendingPathComponent("config.js")),
              let address = String(decoding: body, as: UTF8.self).firstMatch(of: #/PITWALL_API\s*=\s*"([^"]*)"/#)?.1
        else { return nil }
        api = address.isEmpty ? site : URL(string: String(address))
        return api
    }

    // MARK: Alerts

    /// Asks for permission the first time an alert is switched on. False if notifications are off for Pitwall.
    func allowAlerts() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    /// Estimates move while a race runs, so every refresh replaces the pending alerts.
    func planAlerts() async {
        let center = UNUserNotificationCenter.current(), settings = UserDefaults.standard
        alerted.formUnion(planned.filter { $0.value <= .now }.keys)   // a later estimate must not repeat an alert
        center.removeAllPendingNotificationRequests()
        planned = [:]
        for race in races {
            if settings.bool(forKey: Self.qualifyingAlerts) {
                await plan("quali:" + race.raceId, at: date(race.qualiAt - 300),
                           title: "Qualifying in 5 minutes", body: race.title)
            }
            if settings.bool(forKey: Self.lightsAlerts), let start = race.startAt {
                await plan("lights:" + race.raceId, at: date(start - 60), title: "Lights out in 1 minute", body: race.title)
            }
        }
    }

    private func plan(_ id: String, at time: Date, title: String, body: String) async {
        let wait = time.timeIntervalSinceNow
        guard wait > 0, wait < 2 * 3600, !alerted.contains(id) else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        planned[id] = time
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(
            identifier: id, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)))
    }
}

struct SessionsMenu: View {
    @ObservedObject var sessions: Sessions
    @AppStorage(Sessions.qualifyingAlerts) private var qualifying = false
    @AppStorage(Sessions.lightsAlerts) private var lights = false
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        if sessions.onTrack, let live = sessions.live { Text("On track now: \(live.title)") }
        if let next = sessions.next {
            Text("Next: \(next.title)")
            Text("Qualifying about \(sessions.date(next.qualiAt).formatted(date: .omitted, time: .shortened))")
            if let start = next.startAt {
                Text("Lights out about \(sessions.date(start).formatted(date: .omitted, time: .shortened))")
            }
        } else {
            Text("No schedule right now")
        }
        Divider()
        Toggle("Alert 5 Minutes Before Qualifying", isOn: alert($qualifying))
        Toggle("Alert 1 Minute Before Lights Out", isOn: alert($lights))
        Divider()
        Button("Open Pitwall") {
            openWindow(id: "main")
            NSApp.activate(ignoringOtherApps: true)
        }
        Button("Quit Pitwall") { NSApp.terminate(nil) }
    }

    private func alert(_ setting: Binding<Bool>) -> Binding<Bool> {
        Binding(get: { setting.wrappedValue }, set: { on in
            Task {
                if on, !(await sessions.allowAlerts()) {
                    let help = NSAlert()
                    help.messageText = "Notifications are off for Pitwall"
                    help.informativeText = "Turn them on in System Settings > Notifications > Pitwall, then try again."
                    help.runModal()
                    return
                }
                setting.wrappedValue = on
                await sessions.planAlerts()
            }
        })
    }
}
