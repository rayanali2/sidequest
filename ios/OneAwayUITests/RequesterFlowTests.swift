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
        if !app.navigationBars.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Hi, '")).firstMatch
            .waitForExistence(timeout: 10) {
            throw XCTSkip("No local backend with seeded personas on API_BASE_URL; start one with `make migrate seed backend`.")
        }
    }

    func testOneButtonCreatesRunsAndShowsTheLiveTimeline() throws {
        app.buttons["New quest"].firstMatch.tap()
        let ask = app.textFields.firstMatch
        XCTAssertTrue(ask.waitForExistence(timeout: 5))
        ask.tap()
        ask.typeText("A 5-minute intro chat with a founder, at Stan HQ today")

        app.buttons["Cash"].tap()
        let amount = app.textFields["20"]
        amount.tap()
        amount.typeText("25.55")
        // The split is shown before the button, to the cent, and says what kind of money it is.
        XCTAssertTrue(app.staticTexts["$25.55 CAD → $20.44 CAD Helper / $5.11 CAD Scout"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Stripe test mode. Not real money.'")).firstMatch.exists)

        app.buttons["Find my person"].tap()

        // One tap: the quest screen opens and real steps arrive on the live timeline.
        XCTAssertTrue(app.staticTexts["Timeline"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["Scout picked"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["Sent to the Scout"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Finding a Scout"].exists)
        XCTAssertFalse(app.staticTexts["AI stand-in"].exists)  // nobody stood in for anyone
    }
}
