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

    @MainActor
    func testFollows() throws {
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
            let one = try find(wish.label ?? "", in: app, within: wait)
            if let held = wish.text.flatMap(Double.init) { one.press(forDuration: held) } else { one.tap() }
            return one.label
        case "type":
            app.typeText(wish.text ?? "")
            return "typed"
        case "touch":
            app.coordinate(withNormalizedOffset: CGVector(dx: wish.x ?? 0.5, dy: wish.y ?? 0.5)).press(forDuration: wait)
            return "touched"
        case "screen":
            return app.debugDescription
        case "end":
            return "bye"
        default:
            throw No(description: "what is \(wish.what)?")
        }
    }

    @MainActor
    private func find(_ label: String, in app: XCUIApplication, within seconds: Double) throws -> XCUIElement {
        let named = NSPredicate(format: "label == %@ OR identifier == %@ OR placeholderValue == %@", label, label, label)
        let end = Date().addingTimeInterval(seconds)
        repeat {
            for kind in [app.buttons, app.textFields, app.secureTextFields, app.links, app.switches, app.staticTexts, app.otherElements] {
                let all = kind.matching(named)
                for i in 0..<min(all.count, 6) where all.element(boundBy: i).isHittable { return all.element(boundBy: i) }
            }
            Thread.sleep(forTimeInterval: 0.2)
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
