import XCTest

/// Real taps through the Requester's loop, against a local backend with seeded test personas
/// (`make migrate seed backend`). Skipped when that backend isn't running. Run with `make ios-ui`.
final class RequesterFlowTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["--test-persona"]
        app.launch()
        if !app.buttons["Account"].waitForExistence(timeout: 10) {
            throw XCTSkip("No local backend with seeded personas on API_BASE_URL; start one with `make migrate seed backend`.")
        }
    }

    func testOneButtonCreatesRunsAndShowsTheLiveTimeline() throws {
        shot("home")
        app.compose("A 5-minute intro chat with a founder, at Stan HQ today", cash: "25.55")
        // The split is shown before the button, to the cent, and says what kind of money it is.
        XCTAssertTrue(app.staticTexts["$25.55 CAD → $20.44 CAD Helper / $5.11 CAD Scout"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Stripe test mode. Not real money.'")).firstMatch.exists)
        shot("details")
        app.buttons["Done"].tap()
        app.buttons["Find my person"].tap()

        // One tap: the quest screen opens with one headline and the route, and real steps arrive behind "More".
        let headline = app.staticTexts["quest-headline"]
        XCTAssertTrue(headline.waitForExistence(timeout: 15))
        XCTAssertTrue(app.otherElements["route"].exists)
        let asking = NSPredicate(format: "label BEGINSWITH 'Asking'")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: asking, object: headline)], timeout: 25), .completed)
        shot("quest-asking")
        app.buttons["More"].tap()
        XCTAssertTrue(app.staticTexts["What happened"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Scout picked"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["Sent to the Scout"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["AI stand-in"].exists)  // nobody stood in for anyone
        shot("quest-more")
    }

    /// The whole loop on the Requester's phone. The test plays the Scout and the Helper over the API
    /// (they use the web), and taps everything the Requester does.
    func testCheckInConfirmAndReceipt() throws {
        app.compose("A 5-minute intro chat with a founder, at Stan HQ today", cash: "20")
        app.buttons["Done"].tap()
        app.buttons["Find my person"].tap()
        let headline = app.staticTexts["quest-headline"]
        XCTAssertTrue(headline.waitForExistence(timeout: 30))

        // The Scout vouches for their top suggestion and shares the link; the Helper says yes.
        let quests = try Backend.get("quests") as! [[String: Any]]
        let questID = quests[0]["id"] as! String
        let scoutLink = try Backend.post("quests/\(questID)/scout-link") as! [String: Any]
        let scoutName = ((scoutLink["scout"] as! [String: Any])["display_name"] as! String)
        let scout = (scoutLink["scout_link"] as! String).components(separatedBy: "/").last!
        let card = try Backend.get("scout/\(scout)") as! [String: Any]
        let suggested = (card["suggested_helpers"] as! [[String: Any]])[0]
        let helperName = suggested["display_name"] as! String
        let vouched = try Backend.post("scout/\(scout)/vouch", ["contact_id": suggested["contact_id"]!, "vouch": "Knows this cold"]) as! [String: Any]
        let helper = (vouched["helper_link"] as! String).components(separatedBy: "/").last!
        // Until the Scout sends it on, the Requester can send them their link; after that the button is gone.
        let scoutButton = app.buttons["Send \(first(scoutName)) their link"]
        XCTAssertTrue(scoutButton.waitForExistence(timeout: 10))
        _ = try Backend.post("scout/\(scout)/forward", ["channel": "COPY"])
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: scoutButton)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 10), .completed, "the Scout's link is still offered after they sent it on")
        shot("quest-waiting")
        _ = try Backend.post("helper/\(helper)/accept", ["qualified": true, "available": true])

        // The headline says the Helper said yes, and the one action is the check-in code.
        let yes = NSPredicate(format: "label ENDSWITH 'said yes.'")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: yes, object: headline)], timeout: 20), .completed)
        let showCode = app.buttons["Show check-in code"]
        XCTAssertTrue(showCode.waitForExistence(timeout: 10))
        shot("quest-yes")
        app.buttons["More"].tap()
        app.buttons["Reschedule"].tap()
        XCTAssertTrue(app.staticTexts["Move it."].waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 1)
        shot("reschedule")
        app.buttons["Close"].tap()
        XCTAssertTrue(showCode.waitForExistence(timeout: 10))
        showCode.tap()

        // The QR and PIN are on screen; the Helper types the PIN on their phone.
        let pin = app.staticTexts["checkin-pin"]
        XCTAssertTrue(pin.waitForExistence(timeout: 10))
        XCTAssertTrue(app.images["Check-in QR code"].exists)
        XCTAssertEqual(pin.label.count, 6)
        Thread.sleep(forTimeInterval: 1)  // the code arrives over 0.64 s
        shot("checkin")
        _ = try Backend.post("helper/\(helper)/checkin", ["pin": pin.label])

        // Checked in: the code screen closes itself and "It happened" is waiting.
        let qr = app.images["Check-in QR code"]
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: qr)
        XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 20), .completed, "the code screen didn't close after check-in")
        let itHappened = app.buttons["It happened"]
        XCTAssertTrue(itHappened.waitForExistence(timeout: 20))
        shot("meetup")
        itHappened.tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'You confirmed. Waiting for'")).firstMatch.waitForExistence(timeout: 10))
        _ = try Backend.post("helper/\(helper)/confirm", ["done": true])

        // Both confirmed: completed, and the receipt tells the real story with labeled money.
        let receipt = app.buttons["Receipt"]
        XCTAssertTrue(receipt.waitForExistence(timeout: 20))
        receipt.tap()
        XCTAssertTrue(app.staticTexts["receipt-headline"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts["receipt-headline"].label, "One hop away.")
        for text in [scoutName, helperName, "“Knows this cold”"] {
            XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 5), text)
        }
        XCTAssertTrue(app.staticTexts["$16.00"].exists)
        XCTAssertTrue(app.staticTexts["$4.00"].exists)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Total reward' AND label CONTAINS '$20.00 CAD'")).firstMatch.exists)
        XCTAssertFalse(app.staticTexts["AI stand-in"].exists)
        XCTAssertTrue(app.buttons["Ask again"].exists)
        shot("receipt")
    }

    func testFriendsShowsWhoIsReadyAndTheInviteLink() throws {
        app.buttons["Account"].firstMatch.tap()
        app.buttons["Friends"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Your friends."].waitForExistence(timeout: 10))
        let friends = try Backend.get("friends") as! [[String: Any]]
        let ready = friends.first { ($0["they_allow_routing"] as? Bool) == true && ($0["status"] as? String) == "CONFIRMED" }
        let name = (ready?["friend"] as? [String: Any])?["display_name"] as? String
        XCTAssertNotNil(name, "the seeded personas have a friend ready as a Scout")
        XCTAssertTrue(app.staticTexts[name ?? ""].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Ready as a Scout"].firstMatch.exists)
        XCTAssertTrue(app.buttons["Invite a friend"].firstMatch.waitForExistence(timeout: 10))
        shot("friends")
    }

    private func first(_ name: String) -> String { name.split(separator: " ").first.map(String.init) ?? name }

    /// With SCREENSHOT_DIR set (`make ios-ui SHOTS=/some/folder`), saves what's on screen there.
    private func shot(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"], !folder.isEmpty else { return }
        let file = URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

/// The Scout's and Helper's side of the loop, over the local API. The Requester persona's dev header
/// is only needed for the Requester's own endpoints; Scout and Helper links carry their own token.
enum Backend {
    /// The same server the app was built against: `make ios-ui API=http://localhost:8010` points both at a
    /// second, key-free backend, so the test can run next to a dev server that has real keys.
    static let base = URL(string: (ProcessInfo.processInfo.environment["API_BASE_URL"] ?? "http://localhost:8000") + "/api/")!

    static func get(_ path: String) throws -> Any { try send(path, method: "GET", body: nil) }
    static func post(_ path: String, _ body: [String: Any] = [:]) throws -> Any { try send(path, method: "POST", body: body) }

    private static func send(_ path: String, method: String, body: [String: Any]?) throws -> Any {
        var request = URLRequest(url: URL(string: path, relativeTo: base)!)
        request.httpMethod = method
        request.setValue("demo_rayan", forHTTPHeaderField: "X-Dev-User")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        var result: Result<Any, Error> = .failure(URLError(.timedOut))
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { data, response, error in
            defer { done.signal() }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard let data, (200..<300).contains(status) else {
                let detail = data.flatMap { String(data: $0, encoding: .utf8) } ?? "\(String(describing: error))"
                result = .failure(NSError(domain: "Backend", code: status, userInfo: [NSLocalizedDescriptionKey: "\(method) \(path) → \(status): \(detail)"]))
                return
            }
            result = Result { try JSONSerialization.jsonObject(with: data.isEmpty ? Data("{}".utf8) : data) }
        }.resume()
        done.wait()
        return try result.get()
    }
}

extension XCUIApplication {
    /// Types the ask on the home screen's one line; with `cash`, opens "Add a reward or a time" and sets the amount.
    /// Leaves the details sheet open when there is an amount (the caller taps "Done"), otherwise the ask is ready to send.
    func compose(_ ask: String, cash: String? = nil) {
        let line = descendants(matching: .any)["composer"]
        XCTAssertTrue(line.waitForExistence(timeout: 5))
        line.tap()
        line.typeText(ask)
        guard let cash else { return }
        buttons.matching(NSPredicate(format: "label BEGINSWITH 'Add a reward or a time'")).firstMatch.tap()
        buttons["Cash"].tap()
        textFields["20"].tap()
        textFields["20"].typeText(cash)
    }
}
