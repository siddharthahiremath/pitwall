import AppKit
import SwiftUI
import UserNotifications
import WebKit

/// The app is a window onto the live website, so every site deploy, race and account is the same in both.
/// `open dist/Pitwall.app --args -site http://localhost:4174` points it at a local server instead.
let site = UserDefaults.standard.string(forKey: "site").flatMap(URL.init(string:))
    ?? URL(string: "https://pitwalls.vercel.app/")!

/// The site's own background (--ink), so the window never flashes white while a page loads.
let ink = NSColor(srgbRed: 0x09 / 255, green: 0x0b / 255, blue: 0x0f / 255, alpha: 1)

@MainActor
final class Browser: NSObject, ObservableObject {
    static let shared = Browser()

    @Published private(set) var error: String?
    let page: WKWebView
    private var popups: [WKWebView: NSWindow] = [:]
    private var parkedAt: URL?   // where the page was when its window closed

    private override init() {
        let config = WKWebViewConfiguration()
        config.preferences.isElementFullscreenEnabled = true
        config.applicationNameForUserAgent = "PitwallMac/1.0"
        Self.graphics.forEach(config.userContentController.addUserScript)
        page = WKWebView(frame: .zero, configuration: config)
        super.init()
        page.underPageBackgroundColor = ink
        page.setValue(false, forKey: "drawsBackground")   // no white flash; opaque again once the site draws
        page.allowsBackForwardNavigationGestures = true
        page.navigationDelegate = self
        page.uiDelegate = self
        page.load(URLRequest(url: site))
        Task { await keepCurrent() }
    }

    /// The Ultra level and photo mode (macos/graphics), added to the site's own pages and nowhere else.
    private static var graphics: [WKUserScript] {
        func file(_ name: String) -> String? {
            Bundle.main.url(forResource: name, withExtension: "js", subdirectory: "graphics")
                .flatMap { try? String(contentsOf: $0, encoding: .utf8) }
        }
        guard let boot = file("boot"), let ultra = file("ultra"),
              let module = try? String(decoding: JSONEncoder().encode(ultra), as: UTF8.self) else { return [] }
        let host = site.port.map { "\(site.host ?? ""):\($0)" } ?? site.host ?? ""
        let here = "location.protocol === '\(site.scheme ?? "https"):' && location.host === '\(host)'"
        // A module can use the site's import map. A user script on its own can't.
        let load = "document.head.append(Object.assign(document.createElement('script'), { type: 'module', textContent: \(module) }))"
        #if arch(arm64)
        let cores = ProcessInfo.processInfo.processorCount   // the page is told 8 at most
        #else
        let cores = 8   // Intel Macs have more processor cores than their graphics can keep up with
        #endif
        return [("if (\(here)) { \(boot); window.pitwallMac.cores = \(cores) }", .atDocumentStart), ("if (\(here)) \(load);", .atDocumentEnd)]
            .map { WKUserScript(source: $0, injectionTime: $1, forMainFrameOnly: true) }
    }

    func takePhoto() { page.evaluateJavaScript("window.pitwallMac?.photo?.()") }

    func reload() {
        error = nil
        if page.url == nil { page.load(URLRequest(url: site)) } else { page.reload() }
    }

    /// A closed window drops the page, so the menu bar item costs next to nothing. Reopening loads it again.
    func park() {
        parkedAt = page.url ?? site
        page.load(URLRequest(url: URL(string: "about:blank")!))
    }

    func unpark() {
        guard let url = parkedAt else { return }
        parkedAt = nil
        page.load(URLRequest(url: url))
    }

    func zoom(by factor: CGFloat) { page.pageZoom = min(3, max(0.5, page.pageZoom * factor)) }

    private func isSite(_ url: URL) -> Bool {
        url.scheme == site.scheme && url.host == site.host && url.port == site.port
    }
}

// MARK: - Staying current

/// The newest commit on main that touches the site. Server-only commits need no reload.
let siteCommits = URL(
    string: "https://api.github.com/repos/siddharthahiremath/pitwall/commits?sha=main&path=static&per_page=1")!
let checkInterval = Duration.seconds(300)   // GitHub allows 60 anonymous requests an hour
let retryInterval = Duration.seconds(15)    // the gap between sessions can be as short as a minute
let deployTime = Duration.seconds(120)      // Vercel puts a commit on the site in well under a minute

extension Browser {
    /// Every commit on main deploys to the site, so a launch or reload is always current.
    /// This picks up the commits that land while the app is open.
    private func keepCurrent() async {
        var seen: String?
        var outdated = false
        while true {
            if !outdated, let commit = await newestCommit() {
                if let seen, seen != commit {
                    outdated = true
                    try? await Task.sleep(for: deployTime)
                }
                seen = commit
            }
            if outdated, await isGoodMoment() {
                outdated = false
                if parkedAt == nil { reload() }
            }
            try? await Task.sleep(for: outdated ? retryInterval : checkInterval)
        }
    }

    /// Not while someone is watching a session, and not while a reload would lose work.
    private func isGoodMoment() async -> Bool {
        if parkedAt != nil { return true }
        let visible = page.window?.occlusionState.contains(.visible) == true
        if visible, ["/", "/f3", "/race-b"].contains(page.url?.path) {
            await Sessions.shared.refresh()
            if Sessions.shared.onTrack { return false }
        }
        return await nothingToLose()
    }

    private func newestCommit() async -> String? {
        struct Commit: Decodable { let sha: String }
        guard let (body, _) = try? await URLSession.shared.data(from: siteCommits) else { return nil }
        return try? JSONDecoder().decode([Commit].self, from: body).first?.sha
    }

    /// False while a dialog (sign-in, script editor), unsaved input, the HUD editor or the livery designer is open.
    private func nothingToLose() async -> Bool {
        let check = """
            !location.pathname.startsWith("/livery") &&
            ![...document.querySelectorAll("[role=dialog], textarea, .hud-editing")].some((open) => open.offsetWidth) &&
            ![...document.querySelectorAll("input:not([type=range],[type=checkbox],[type=radio])")]
                .some((field) => field === document.activeElement || field.value !== field.defaultValue)
            """
        guard popups.isEmpty else { return false }
        return (try? await page.evaluateJavaScript(check)) as? Bool == true
    }
}

// MARK: - Navigation

extension Browser: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if action.shouldPerformDownload { return decisionHandler(.download) }
        // Frames inside a page and the sign-in popup navigate freely. The main window stays on the site.
        guard webView === page, action.targetFrame?.isMainFrame == true,
              let url = action.request.url, !isSite(url), url.scheme != "about"
        else { return decisionHandler(.allow) }
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === page else { return }
        error = nil
        page.setValue(true, forKey: "drawsBackground")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError failure: Error) {
        // Cancelled loads and links that became downloads or opened elsewhere aren't connection problems.
        guard webView === page, (failure as NSError).domain == NSURLErrorDomain,
              (failure as NSError).code != NSURLErrorCancelled else { return }
        error = failure.localizedDescription
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

// MARK: - Dialogs, uploads and popups

extension Browser: WKUIDelegate {
    func webView(
        _ webView: WKWebView,
        createWebViewWith config: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        // Google sign-in reports back to the page that opened it, so it needs a window of this app.
        guard url.host == "accounts.google.com", action.navigationType != .linkActivated else {
            NSWorkspace.shared.open(url)
            return nil
        }
        let size = NSSize(width: windowFeatures.width?.doubleValue ?? 500, height: windowFeatures.height?.doubleValue ?? 640)
        let popup = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: config)
        popup.navigationDelegate = self
        popup.uiDelegate = self
        let window = NSWindow(
            contentRect: popup.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.title = "Sign in"
        window.isReleasedWhenClosed = false
        window.contentView = popup
        window.delegate = self
        window.center()
        window.makeKeyAndOrderFront(nil)
        popups[popup] = window
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) { popups[webView]?.close() }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
    ) {
        _ = ask(message, buttons: ["OK"])
        completionHandler()
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
    ) {
        completionHandler(ask(message, buttons: ["OK", "Cancel"]))
    }

    func webView(
        _ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void
    ) {
        let field = NSTextField(string: defaultText ?? "")
        field.frame = NSRect(x: 0, y: 0, width: 260, height: 24)
        completionHandler(ask(prompt, buttons: ["OK", "Cancel"], accessory: field) ? field.stringValue : nil)
    }

    private func ask(_ message: String, buttons: [String], accessory: NSView? = nil) -> Bool {
        let alert = NSAlert()
        alert.messageText = message
        alert.accessoryView = accessory
        buttons.forEach { alert.addButton(withTitle: $0) }
        if let accessory { alert.window.initialFirstResponder = accessory }
        return alert.runModal() == .alertFirstButtonReturn
    }
}

extension Browser: NSWindowDelegate {
    func windowWillClose(_ notification: Notification) {
        popups = popups.filter { $0.value !== notification.object as? NSWindow }
    }
}

// MARK: - Downloads

extension Browser: WKDownloadDelegate {
    func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        guard panel.runModal() == .OK, let url = panel.url else { return completionHandler(nil) }
        // The panel already asked before replacing a file, and WebKit won't write over one.
        try? FileManager.default.removeItem(at: url)
        completionHandler(url)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        _ = ask("The download failed. \(error.localizedDescription)", buttons: ["OK"])
    }
}

// MARK: - App

/// Holds the page and swallows the keys it leaves unhandled, which would otherwise beep on every WASD press.
final class PageContainer: NSView {
    override func keyDown(with event: NSEvent) {}

    override func viewDidMoveToWindow() {
        guard let window else { return }
        window.backgroundColor = ink
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.makeFirstResponder(subviews.first)
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(closed), name: NSWindow.willCloseNotification, object: window)
        center.addObserver(self, selector: #selector(shown), name: NSWindow.didBecomeKeyNotification, object: window)
        Browser.shared.unpark()
    }

    @objc private func closed() { Browser.shared.park() }
    @objc private func shown() { Browser.shared.unpark() }
}

struct PageView: NSViewRepresentable {
    let page: WKWebView

    func makeNSView(context: Context) -> PageContainer {
        let container = PageContainer()
        page.frame = container.bounds
        page.autoresizingMask = [.width, .height]
        container.addSubview(page)
        return container
    }

    func updateNSView(_ view: PageContainer, context: Context) {}
}

struct ContentView: View {
    @ObservedObject var browser: Browser

    var body: some View {
        ZStack {
            PageView(page: browser.page)
            if let error = browser.error {
                VStack(spacing: 16) {
                    Text("Can't reach Pitwall").font(.title2)
                    Text(error).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button("Try Again", action: browser.reload).buttonStyle(.borderedProminent)
                }
                .padding(32)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color(nsColor: ink))
            }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
        Task { await Sessions.shared.run() }
    }

    /// Closing the window leaves the countdown and alerts running in the menu bar.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// Alerts follow live estimates, so they would be wrong once the app stops updating them.
    func applicationWillTerminate(_ notification: Notification) {
        UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions { [.banner, .sound] }
}

@main
struct PitwallApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var browser = Browser.shared
    @StateObject private var sessions = Sessions.shared

    var body: some Scene {
        Window("Pitwall", id: "main") {
            ContentView(browser: browser).frame(minWidth: 480, minHeight: 480)
        }
        .defaultSize(width: 1440, height: 900)
        .commands {
            CommandGroup(before: .toolbar) {
                Button("Back") { browser.page.goBack() }.keyboardShortcut("[")
                Button("Forward") { browser.page.goForward() }.keyboardShortcut("]")
                Button("Reload") { browser.reload() }.keyboardShortcut("r")
                Divider()
                Button("Actual Size") { browser.page.pageZoom = 1 }.keyboardShortcut("0")
                Button("Zoom In") { browser.zoom(by: 1.1) }.keyboardShortcut("+")
                Button("Zoom Out") { browser.zoom(by: 1 / 1.1) }.keyboardShortcut("-")
                Divider()
                Button("Photo Mode") { browser.takePhoto() }.keyboardShortcut("p", modifiers: [.command, .shift])
                Divider()
            }
        }
        MenuBarExtra {
            SessionsMenu(sessions: sessions)
        } label: {
            HStack {
                Image(systemName: "flag.checkered")
                Text(sessions.headline)
            }
        }
    }
}
