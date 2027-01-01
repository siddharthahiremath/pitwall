// Draws the installer window's background: background.swift <output.png> <scale>
import AppKit

let scale = Int(CommandLine.arguments[2])!
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: 600 * scale, pixelsHigh: 400 * scale, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
rep.size = NSSize(width: 600, height: 400)
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
// Light, because Finder draws the icon names in black over a picture.
NSColor(srgbRed: 0.95, green: 0.95, blue: 0.96, alpha: 1).setFill()
NSRect(x: 0, y: 0, width: 600, height: 400).fill()

func write(_ text: String, y: CGFloat, font: NSFont, color: NSColor) {
    let line = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: color])
    line.draw(at: NSPoint(x: (600 - line.size().width) / 2, y: y))
}
let ink = NSColor(srgbRed: 0.035, green: 0.043, blue: 0.06, alpha: 1)
write("Drag Pitwall into Applications", y: 325, font: .systemFont(ofSize: 24, weight: .bold), color: ink)
write("First launch blocked? System Settings > Privacy & Security > Open Anyway",
      y: 34, font: .systemFont(ofSize: 12), color: ink.withAlphaComponent(0.65))

let arrow = NSBezierPath()
arrow.move(to: NSPoint(x: 255, y: 205)); arrow.line(to: NSPoint(x: 343, y: 205))
arrow.move(to: NSPoint(x: 320, y: 228)); arrow.line(to: NSPoint(x: 343, y: 205)); arrow.line(to: NSPoint(x: 320, y: 182))
arrow.lineWidth = 9
arrow.lineCapStyle = .round
arrow.lineJoinStyle = .round
NSColor(srgbRed: 1, green: 45 / 255, blue: 85 / 255, alpha: 1).setStroke()
arrow.stroke()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
