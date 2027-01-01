import CoreNFC
import XCTest

/// The hand on a simulated iPhone. It presses what a person presses, in any app, and reads what stands on the screen. Whoever plays writes one
/// wish after the other as a file and finds the answer beside it (played/iphone.mjs).
final class Hand: XCTestCase {
    private struct Wish: Decodable {
        let id: Int
        let what: String
        var app: String?
        var label: String?
        var text: String?
        var seconds: Double?
        var x: Double?
        var y: Double?
    }

    private struct No: Error, CustomStringConvertible { let description: String }

    /// Before each press and letter Apple's tool waits until an app stands still, up to a minute. Our pages always move a little.
    private static func neverWaits() {
        guard let process: AnyClass = NSClassFromString("XCUIApplicationProcess") else { return }
        let one: @convention(block) (AnyObject, Bool) -> Void = { _, _ in }
        let two: @convention(block) (AnyObject, Bool, Bool) -> Void = { _, _, _ in }
        for (name, nothing) in [
            ("waitForQuiescenceIncludingAnimationsIdle:", imp_implementationWithBlock(one)),
            ("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", imp_implementationWithBlock(two)),
        ] {
            if let method = class_getInstanceMethod(process, NSSelectorFromString(name)) { method_setImplementation(method, nothing) }
        }
    }

    @MainActor
    func testFollows() throws {
        Self.neverWaits()
        continueAfterFailure = true
        let folder = URL(fileURLWithPath: "/tmp/iphone-hand")
        let asked = folder.appendingPathComponent("wish.json")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("0".utf8).write(to: folder.appendingPathComponent("ready"))
        var last = 0
        while true {
            guard let data = try? Data(contentsOf: asked), let wish = try? JSONDecoder().decode(Wish.self, from: data), wish.id > last else {
                Thread.sleep(forTimeInterval: 0.05)
                continue
            }
            last = wish.id
            var said: [String: Any] = ["id": wish.id]
            do { said["ok"] = try follow(wish) } catch { said["no"] = "\(error)" }
            try JSONSerialization.data(withJSONObject: said).write(to: folder.appendingPathComponent("said-\(wish.id).json"), options: .atomic)
            if wish.what == "end" { return }
        }
    }

    @MainActor
    private func follow(_ wish: Wish) throws -> String {
        let app = XCUIApplication(bundleIdentifier: wish.app ?? "com.apple.mobilesafari")
        let wait = wish.seconds ?? 10
        switch wish.what {
        case "open":
            guard let text = wish.text, let url = URL(string: text) else { throw No(description: "no link") }
            XCUIDevice.shared.system.open(url)
            return "opened"
        case "tag":
            // What lies on the tag goes through Apple's own reader of such messages, as it does when an iPhone is held there.
            guard let message = NFCNDEFMessage(data: Data(hex: wish.text ?? "")), let first = message.records.first else {
                throw No(description: "Apple reads no message in it")
            }
            guard let url = first.wellKnownTypeURIPayload() else { throw No(description: "Apple reads no link in it") }
            return url.absoluteString
        case "press":
            let at = try find(wish.label ?? "", in: app, within: wait)
            touch(at, seconds: wish.text.flatMap(Double.init) ?? 0.05)
            return "\(Int(at.x)),\(Int(at.y))"
        case "touch":
            touch(CGPoint(x: wish.x ?? 0, y: wish.y ?? 0), seconds: wait)
            return "touched"
        case "type":
            app.typeText(wish.text ?? "")
            return "typed"
        case "screen":
            return try all(in: app).filter { !$0.label.isEmpty || $0.placeholderValue?.isEmpty == false }.map { one in
                "\(one.elementType.rawValue)|\(one.label)|\(one.value.map { "\($0)" } ?? "")|\(Int(one.frame.midX)),\(Int(one.frame.midY))"
            }.joined(separator: "\n")
        case "end":
            return "bye"
        default:
            throw No(description: "what is \(wish.what)?")
        }
    }

    /// The whole screen read once. Our pages always move a little, and Apple's own press waits until an app stands still.
    @MainActor
    private func all(in app: XCUIApplication) throws -> [any XCUIElementSnapshot] {
        func below(_ one: any XCUIElementSnapshot) -> [any XCUIElementSnapshot] { [one] + one.children.flatMap(below) }
        return below(try app.snapshot())
    }

    /// A finger on the glass, whichever app is under it.
    @MainActor
    private func touch(_ at: CGPoint, seconds: Double, to: CGPoint? = nil) {
        let glass = XCUIApplication(bundleIdentifier: "com.apple.springboard").coordinate(withNormalizedOffset: .zero)
        let from = glass.withOffset(CGVector(dx: at.x, dy: at.y))
        guard let to else { return from.press(forDuration: seconds) }
        from.press(forDuration: seconds, thenDragTo: glass.withOffset(CGVector(dx: to.x, dy: to.y)))
    }

    private static let pressed: [XCUIElement.ElementType] = [
        .button, .textField, .secureTextField, .link, .radioButton, .popUpButton, .comboBox, .menuItem, .switch, .cell, .staticText, .other,
    ]

    /// Where something of this name stands. What lies above or below the screen is moved there first.
    @MainActor
    private func find(_ label: String, in app: XCUIApplication, within seconds: Double) throws -> CGPoint {
        let end = Date().addingTimeInterval(seconds)
        repeat {
            let named = try all(in: app).filter {
                ($0.label == label || $0.identifier == label || $0.placeholderValue == label) && $0.frame.width > 0 && Self.pressed.contains($0.elementType)
            }.sorted { Self.pressed.firstIndex(of: $0.elementType)! < Self.pressed.firstIndex(of: $1.elementType)! }
            if let one = named.first {
                let at = CGPoint(x: one.frame.midX, y: one.frame.midY)
                if (60...775).contains(at.y) || app.label != "Safari" { return at }
                let by = min(max(at.y - 420, -350), 350)
                touch(CGPoint(x: 395, y: 420 + by / 2), seconds: 0.05, to: CGPoint(x: 395, y: 420 - by / 2))
            }
            Thread.sleep(forTimeInterval: 0.3)
        } while Date() < end
        throw No(description: "nothing called \(label) can be pressed")
    }
}

private extension Data {
    init(hex: String) {
        let digits = Array(hex)
        self.init(stride(from: 0, to: digits.count - 1, by: 2).compactMap { UInt8(String(digits[$0...$0 + 1]), radix: 16) })
    }
}
