import XCTest

/// The stage demo's app (`make ios-ui-stage`): built with TEST_MODE_LABELS=off and pointed at a stage stack, whose
/// Stripe is the local stand-in. Rayan picks the reward, sees the split, holds it with one tap, and the quest is
/// sent to the Scout, with no "test mode" wording anywhere. Skipped unless the runner sets STAGE=1.
final class StageTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        guard ProcessInfo.processInfo.environment["STAGE"] == "1" else {
            throw XCTSkip("Run with `make ios-ui-stage`: a stage stack and an app built with TEST_MODE_LABELS=off.")
        }
        app = XCUIApplication()
        app.launchArguments = ["--test-persona"]
        app.launch()
        XCTAssertTrue(app.buttons["Account"].waitForExistence(timeout: 15))
    }

    func testRayanPicksTheRewardAndHoldsItWithNoTestModeWording() throws {
        app.compose("I want an intro to a CEO", cash: "100")
        // The split before the button, in plain words.
        XCTAssertTrue(app.staticTexts["$100.00 CAD → $80.00 CAD Helper / $20.00 CAD Scout"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Released only when you both confirm it happened."].exists)
        assertNoTestWording()
        app.buttons["Done"].tap()

        app.buttons["Find my person"].tap()
        // One tap holds the reward; Stripe's own card form isn't offered on the stage's local stand-in.
        let hold = app.buttons["Hold $100.00 CAD"]
        XCTAssertTrue(hold.waitForExistence(timeout: 20))
        XCTAssertFalse(app.buttons["Enter a card"].exists)
        XCTAssertFalse(app.buttons["Use Stripe's test card"].exists)
        assertNoTestWording()
        hold.tap()
        let headline = app.staticTexts["quest-headline"]
        let asking = NSPredicate(format: "label BEGINSWITH 'Asking'")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: asking, object: headline)], timeout: 40), .completed)
        assertNoTestWording()
    }

    private func assertNoTestWording() {
        let words = NSPredicate(format: "label CONTAINS[c] 'test mode' OR label CONTAINS[c] 'not real money' "
            + "OR label CONTAINS[c] 'test card' OR label CONTAINS[c] 'simulated'")
        XCTAssertEqual(app.staticTexts.matching(words).count, 0, "test-money wording on screen")
        XCTAssertEqual(app.buttons.matching(words).count, 0, "test-money wording on a button")
    }
}
