import XCTest

/// Somebody signed out takes the phone in their hand: real Safari, real taps, its own keyboard, its own way back.
final class Walk: XCTestCase {
  let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
  override func setUp() { continueAfterFailure = false }

  func shot(_ name: String) {
    let it = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); it.name = name; it.lifetime = .keepAlways; add(it)
  }
  func open(_ port: Int, _ path: String) {
    safari.activate(); sleep(3)
    XCUIDevice.shared.system.open(URL(string: "http://localhost:\(port)\(path)")!)
    _ = safari.wait(for: .runningForeground, timeout: 60)
  }
  func button(_ start: String) -> XCUIElement {
    safari.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
  }
  func tap(_ start: String, _ wait: TimeInterval = 30) {
    let b = button(start)
    XCTAssertTrue(b.waitForExistence(timeout: wait), "\(start) isn't there"); say(start, b)
    XCTAssertTrue(b.isHittable, "\(start) can't be pressed where it stands: \(b.frame)"); b.tap()
  }
  /// The page draws the bar of the result by itself, and the list Safari gives to a reader may come late: then it is pressed where it stands.
  func own() {
    let b = button("Now with my own trades"); say("own", b); print("PLACE all", safari.webViews.buttons.allElementsBoundByIndex.map { $0.label.prefix(24) })
    if b.exists { b.tap() } else { print("LATE own"); print(safari.webViews.firstMatch.debugDescription.prefix(6000)); let near = button("Try another decision").frame; let flat = safari.frame.width > safari.frame.height; safari.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: flat ? near.maxX + 100 : 195, dy: flat ? near.midY : near.maxY + 30)).tap() }
  }
  var barY: CGFloat { safari.webViews.firstMatch.frame.maxY - 40 }
  func say(_ name: String, _ e: XCUIElement) { print("PLACE \(name) \(e.exists ? "\(e.frame)" : "nowhere") of \(safari.frame)") }
  func back() {
    let from = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.004, dy: 0.42)), to = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.42))
    from.press(forDuration: 0.05, thenDragTo: to, withVelocity: XCUIGestureVelocity(900), thenHoldForDuration: 0); sleep(3)
  }

  func browserBack() { let b = safari.buttons["BackButton"].exists ? safari.buttons["BackButton"] : safari.buttons["Back"]; say("browser back", b); b.tap(); sleep(3) }

  /// One way to draw a finger in from the left edge.
  func drag(_ x: CGFloat, _ press: TimeInterval, _ v: CGFloat, _ hold: TimeInterval, _ y: CGFloat = 0.45) {
    let zero = safari.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: y))
    let from = zero.withOffset(CGVector(dx: x, dy: 0)), to = zero.withOffset(CGVector(dx: 340, dy: 4))
    from.press(forDuration: press, thenDragTo: to, withVelocity: v == 0 ? .default : XCUIGestureVelocity(v), thenHoldForDuration: hold); sleep(2)
  }
  func test4Swipe() {
    let ways: [(CGFloat, TimeInterval, CGFloat, TimeInterval)] = [(0, 0, 0, 0), (1, 0, 300, 0), (0, 0.1, 200, 0.2), (0.5, 0, 2000, 0), (-1, 0, 500, 0.1), (3, 0.01, 600, 0.1), (8, 0, 800, 0), (0, 0.6, 400, 0.3), (20, 0, 700, 0)]
    var good: [(CGFloat, TimeInterval, CGFloat, TimeInterval)] = []
    open(4173, "/v?-"); XCTAssertTrue(safari.webViews.links["on"].waitForExistence(timeout: 60))
    for w in ways {
      if !safari.webViews.staticTexts["second page"].exists { safari.webViews.links["on"].tap(); sleep(2) }
      let went = safari.webViews.staticTexts["second page"].exists; drag(w.0, w.1, w.2, w.3); let ok = went && safari.webViews.staticTexts["first page"].exists
      print("LATE bare \(w): went \(went), \(ok ? "GOES BACK" : "nothing")"); if ok { good.append(w) }
    }
    // Control for the control: Safari's own back button does lead back here.
    if safari.webViews.staticTexts["second page"].exists { browserBack(); print("LATE button: \(safari.webViews.staticTexts["first page"].exists)") }
    guard let w = good.first else { print("LATE no drag goes back on a bare page: this simulator can't tell"); return }
    for k in ["p", "o", "y"] {
      open(4173, "/v?\(k)"); _ = safari.webViews.links["on"].waitForExistence(timeout: 30); safari.webViews.links["on"].tap(); sleep(2)
      let went = safari.webViews.staticTexts["second page"].exists; drag(w.0, w.1, w.2, w.3); print("LATE bare \(k): went \(went), \(safari.webViews.staticTexts["first page"].exists ? "GOES BACK" : "nothing")")
    }
    for port in [4173, 4174] {
      open(port, "/home"); tap("Take over this trade", 90); XCTAssertTrue(button("Do nothing").waitForExistence(timeout: 30)); sleep(1)
      drag(w.0, w.1, w.2, w.3); print("LATE app \(port) question: \(button("Do nothing").exists ? "nothing" : "GOES BACK")"); shot("s-\(port)")
      if !button("Do nothing").exists { tap("Take over this trade", 20); sleep(1) }
      tap("Set a stop"); sleep(2); drag(w.0, w.1, w.2, w.3); print("LATE app \(port) stop: \(button("Do nothing").exists ? "GOES BACK" : "nothing")"); shot("t-\(port)")
    }
  }

  /// A thumb that stays on the button: does the press still count?
  func test5Slow() {
    open(4173, "/home"); XCTAssertTrue(button("Take over this trade").waitForExistence(timeout: 90)); sleep(6)
    for s in [0.05, 0.6, 1.5, 3.0] {
      let b = button("Take over this trade"); guard b.waitForExistence(timeout: 20) else { print("LATE \(s) no offer"); shot("w-none"); return }
      b.press(forDuration: s); let ok = button("Do nothing").waitForExistence(timeout: 12); print("LATE held \(s) s: \(ok ? "counts" : "LOST")"); shot("w-\(s)")
      if ok { tap("← Home"); sleep(3) }
    }
  }

  /// The same slow thumb on a page that has nothing but one button.
  func test6Bare() {
    open(4173, "/button"); XCTAssertTrue(button("Press").waitForExistence(timeout: 90)); sleep(3); var n = 0
    for s in [0.05, 0.6, 1.0, 1.5, 3.0, 0.05] {
      button("Press").press(forDuration: s); sleep(2); let ok = safari.webViews.staticTexts["pressed \(n + 1)"].exists; if ok { n += 1 }
      print("LATE bare button held \(s) s: \(ok ? "counts" : "LOST")")
    }
  }

  /// The same presses on the bare button and on ours, in turn. What counts is how long the page itself saw the finger.
  func test7Both() {
    for s in [0.8, 1.1, 1.4, 1.7, 2.0, 2.4] {
      open(4173, "/button"); let p = button("Press"); if p.waitForExistence(timeout: 30) { sleep(2); p.press(forDuration: s); sleep(2); print("LATE bare \(s): \(safari.webViews.staticTexts["pressed 1"].exists ? "counts" : "LOST")") }
      open(4173, "/home"); let b = button("Take over this trade"); if b.waitForExistence(timeout: 60) { sleep(6); b.press(forDuration: s); print("LATE ours \(s): \(button("Do nothing").waitForExistence(timeout: 8) ? "counts" : "LOST")"); shot("o-\(s)") }
    }
  }

  func test1Portrait() {
    open(4173, "/home"); XCTAssertTrue(button("Take over this trade").waitForExistence(timeout: 90)); sleep(2); shot("1-home")
    tap("Take over this trade"); if !button("Do nothing").waitForExistence(timeout: 15) { print("LATE take"); shot("1-again"); tap("Take over this trade") }
    XCTAssertTrue(button("Do nothing").waitForExistence(timeout: 30)); sleep(1); shot("2-decide")
    for one in ["Close", "Set a stop", "Reverse", "Do nothing"] { say(one, button(one)) }
    tap("Close"); sleep(4); shot("3-race"); say("Skip", button("Skip to receipt"))
    _ = button("Now with my own trades").waitForExistence(timeout: 25); shot("4-result")
    safari.webViews.firstMatch.swipeUp(); sleep(1); shot("5-result-below")
    own(); sleep(4); shot("6-own-trades")
    let keys = safari.keyboards.firstMatch; say("keyboard", keys); say("field", safari.webViews.textFields.firstMatch); say("Paste", button("Paste")); say("Read account", button("Read account")); say("Borrow", button("Borrow a public account"))
    print("KEYBOARD \(keys.exists)")
  }
  func test2StopAndBack() {
    // The same drag on two bare pages first: does this kind of drag go back in Safari at all?
    open(4173, "/plain"); let on = safari.webViews.links["on"]; XCTAssertTrue(on.waitForExistence(timeout: 60)); on.tap(); sleep(2); back()
    print("LATE bare pages: the drag \(safari.webViews.staticTexts["first page"].exists ? "goes" : "does not go") back")
    open(4173, "/trade/futures"); tap("Take over this trade", 90); tap("Set a stop"); sleep(1); shot("a-stop")
    let chart = safari.webViews.sliders.firstMatch; say("stop line", chart)
    let line = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)); line.press(forDuration: 0.1, thenDragTo: safari.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.46))); sleep(1); shot("b-pulled")
    back(); if !button("Do nothing").waitForExistence(timeout: 5) { print("LATE swipe"); browserBack() }
    shot("c-back-from-stop"); XCTAssertTrue(button("Do nothing").waitForExistence(timeout: 10), "the question should stand again")
    tap("Close"); sleep(3); shot("d-race"); back(); if !button("Do nothing").waitForExistence(timeout: 5) { print("LATE swipe"); browserBack() }
    shot("d-back-in-the-race"); XCTAssertTrue(button("Do nothing").waitForExistence(timeout: 10), "one step back from the race is the question")
    back(); if button("Do nothing").exists { print("LATE swipe"); browserBack() }
    shot("e-back-home"); XCTAssertTrue(button("Do nothing").exists == false, "one more step is Home")
  }
  func test3Landscape() {
    XCUIDevice.shared.orientation = .landscapeLeft; sleep(2)
    open(4173, "/home"); XCTAssertTrue(button("Take over this trade").waitForExistence(timeout: 90)); sleep(2); shot("l1-home")
    let take = button("Take over this trade"); say("take", take); if !take.isHittable { safari.webViews.firstMatch.swipeUp(); sleep(1); shot("l1-home-below") }
    take.tap(); sleep(2); shot("l2-decide"); say("Close", button("Close")); let c = button("Close"); if !c.isHittable { safari.webViews.firstMatch.swipeUp(); sleep(1); shot("l2-decide-below") }
    c.tap(); sleep(3); shot("l3-race"); _ = button("Now with my own trades").waitForExistence(timeout: 20); shot("l4-result"); own(); sleep(4); shot("l5-own")
    XCUIDevice.shared.orientation = .portrait
  }

  /// Somebody new on an iPhone: the welcome, its pictures, their Markets, and nothing of it when they come again.
  func until(_ start: String, _ done: () -> Bool) -> Bool {
    for n in 1...6 { let b = button(start); if b.exists && b.isHittable { b.tap() }; for _ in 0..<4 { if done() { print("LATE press \(start): counted at try \(n)"); return true }; sleep(1) } }
    print("LATE press \(start): never counted in 6"); return false
  }
  /// A bare button and the welcome's own two, pressed the same way in turn: does this simulator lose presses, or do we?
  func testTourPresses() {
    var bare = 0, watch = 0, skip = 0
    for _ in 1...5 {
      open(4173, "/button"); let p = button("Press"); if p.waitForExistence(timeout: 30) { sleep(3); p.tap(); sleep(2); if safari.webViews.staticTexts["pressed 1"].exists { bare += 1 } }
      open(4173, "/?around"); if button("Watch the tour").waitForExistence(timeout: 60) { sleep(6); button("Watch the tour").tap(); if button("Continue").waitForExistence(timeout: 5) { watch += 1 } }
      open(4173, "/?around"); sleep(2); open(4173, "/?around"); if button("Watch the tour").waitForExistence(timeout: 60) { sleep(6); button("Skip").tap(); sleep(4); if !button("Watch the tour").exists { skip += 1 } }
    }
    print("LATE of 5 single presses counted: bare \(bare), Watch the tour \(watch), Skip \(skip)")
  }
  func testTourWhole() {
    open(4173, "/"); XCTAssertTrue(button("Watch the tour").waitForExistence(timeout: 90), "no welcome"); sleep(2); shot("p1-welcome")
    say("Watch", button("Watch the tour")); say("Skip", button("Skip")); XCTAssertTrue(until("Watch the tour") { button("Continue").exists }, "Watch the tour never counts"); shot("p2-first")
    var n = 0
    while button("Continue").exists && !button("Open Markets").exists && n < 3 { let was = safari.webViews.staticTexts.allElementsBoundByIndex.filter { $0.isHittable }.map { $0.label }.joined(); sleep(5); shot("p3-picture-\(n)"); _ = until("Continue") { button("Open Markets").exists || safari.webViews.staticTexts.allElementsBoundByIndex.filter { $0.isHittable }.map { $0.label }.joined() != was }; n += 1 }
    print("LATE pictures passed: \(n)"); let last = button("Open Markets"); if last.exists { sleep(5); shot("p4-last"); _ = until("Open Markets") { !button("Open Markets").exists } }
    sleep(4); shot("p5-markets"); XCTAssertFalse(button("Open Markets").exists || button("Watch the tour").exists, "the tour still stands")
    open(4173, "/"); sleep(12); shot("p6-again"); XCTAssertFalse(button("Watch the tour").exists, "the welcome came twice"); print("LATE whole: ok")
  }
  func testTourSkip() {
    open(4173, "/"); XCTAssertTrue(button("Watch the tour").waitForExistence(timeout: 90), "no welcome"); sleep(2)
    let skips = safari.webViews.buttons.matching(NSPredicate(format: "label == 'Skip'")).allElementsBoundByIndex.filter { $0.isHittable }; print("LATE skips that can be pressed: \(skips.count)")
    XCTAssertFalse(skips.isEmpty, "no Skip can be pressed"); skips[0].tap(); sleep(4); shot("q1-skipped"); XCTAssertFalse(button("Watch the tour").exists, "Skip left it there")
    safari.terminate(); open(4173, "/"); sleep(12); shot("q2-safari-anew"); XCTAssertFalse(button("Watch the tour").exists, "the welcome came twice")
    open(4173, "/?around"); XCTAssertTrue(button("Watch the tour").waitForExistence(timeout: 60), "the link doesn't open it"); shot("q3-link"); print("LATE skip: ok")
  }
  func testTourSideways() {
    XCUIDevice.shared.orientation = .landscapeLeft; sleep(2); open(4173, "/"); XCTAssertTrue(button("Watch the tour").waitForExistence(timeout: 90), "no welcome"); sleep(2); shot("r1-sideways"); XCTAssertTrue(until("Watch the tour") { button("Continue").exists }, "Watch the tour never counts"); shot("r2-first")
    say("Continue", button("Continue")); XCTAssertTrue(button("Continue").isHittable, "Continue can't be reached sideways"); XCUIDevice.shared.orientation = .portrait; sleep(3); shot("r3-upright"); XCTAssertTrue(button("Continue").isHittable, "Continue can't be reached upright"); print("LATE sideways: ok")
  }

  /// The tall form for a trade, with the keyboard open: as it is now (4173), and with the measurement from before (4174). The field has to lie where the keyboard comes, or Safari leaves the page where it is.
  func keys(_ e: XCUIElement) -> Bool { for _ in 0..<6 { if e.exists && e.isHittable { e.tap() }; if safari.keyboards.firstMatch.waitForExistence(timeout: 4) { return true } }; return false }
  func testTallForm() {
    continueAfterFailure = true
    for (port, name) in [(4173, "now"), (4174, "old"), (4173, "now2")] {
      open(port, "/coin/BTC"); let long = safari.webViews.buttons.matching(NSPredicate(format: "label == 'Long'")).firstMatch
      if !long.waitForExistence(timeout: 90) { shot("k-\(name)-0-no-long"); print("LATE \(name): no Long"); continue }
      sleep(3); let at = safari.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'At a price'")).firstMatch, form = safari.webViews.textFields["Target, a price"]; for _ in 0..<5 { if form.exists { break }; if long.exists && long.isHittable { long.tap() }; _ = form.waitForExistence(timeout: 5) }
      sleep(1); let price = safari.webViews.textFields["Price"]; let was = form.exists ? form.frame.minY : 0; for _ in 0..<4 { if at.exists && at.isHittable { at.tap() }; sleep(2); if price.exists || (form.exists && form.frame.minY > was + 20) { break } }; print("LATE \(name): Target stood at \(was), stands at \(form.exists ? form.frame.minY : 0)")
      if safari.keyboards.firstMatch.exists { print("LATE \(name): keyboard before the field"); let l = safari.webViews.staticTexts["Leverage"].firstMatch; if l.exists && l.isHittable { l.tap() }; sleep(3) }
      print("LATE \(name) fields", safari.webViews.textFields.allElementsBoundByIndex.map { "\($0.label) \($0.frame)" }); shot("k-\(name)-2-form")
      let e = safari.webViews.textFields["Target, a price"]; let ok = keys(e); sleep(3); print("LATE \(name): keyboard \(ok)")
      say("\(name) keyboard", safari.keyboards.firstMatch); say("\(name) Target", e); say("\(name) Review", button("Review")); say("\(name) Close", button("Close this page")); say("\(name) title", safari.webViews.staticTexts["Long Bitcoin"].firstMatch); shot("k-\(name)-3-target")
      if ok && e.exists { e.typeText("9"); sleep(2); shot("k-\(name)-4-typed") }
    }
  }
}
