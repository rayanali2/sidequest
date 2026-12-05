import XCTest

/// Stripe's own card form (PaymentSheet) on the quest screen, against the real Stripe sandbox: it can't run
/// on a fake, because the form is Stripe's. Needs a local backend with a Stripe test key and publishable
/// key and no stage card (`make ios-ui-card` starts one). Skips itself when the backend doesn't ask for a card.
final class CardSheetTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["--test-persona"]
        app.launch()
        if !app.navigationBars.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Hi, '")).firstMatch
            .waitForExistence(timeout: 10) {
            throw XCTSkip("No local backend with seeded personas on API_BASE_URL.")
        }
    }

    func testTypedCardHoldsTheRewardAndStartsTheQuest() throws {
        app.buttons["New quest"].firstMatch.tap()
        let ask = app.textFields.firstMatch
        XCTAssertTrue(ask.waitForExistence(timeout: 5))
        ask.tap()
        ask.typeText("A 5-minute intro chat with a founder, at Stan HQ today")
        app.buttons["Cash"].tap()
        app.textFields["20"].tap()
        app.textFields["20"].typeText("20")
        app.buttons["Find my person"].tap()

        // Either the quest asks for a card, or (no Stripe on this backend) it simply starts.
        let enterCard = app.buttons["Enter a card"]
        let started = app.staticTexts["Timeline"]
        let deadline = Date().addingTimeInterval(20)
        while !enterCard.exists && !started.exists && Date() < deadline { _ = enterCard.waitForExistence(timeout: 1) }
        guard enterCard.exists else {
            throw XCTSkip("This backend didn't ask for a card (Stripe off, or a stage card is set).")
        }
        enterCard.tap()

        // Stripe's sheet: card number, expiry, CVC, and a postal code for the country it picks.
        let number = app.textFields["Card number"]
        XCTAssertTrue(number.waitForExistence(timeout: 30), "Stripe's card form didn't open")
        number.tap()
        number.typeText("4242424242424242")
        app.textFields["MM / YY"].tap()
        app.textFields["MM / YY"].typeText("1234")
        app.textFields["CVC"].tap()
        app.textFields["CVC"].typeText("123")
        for label in ["ZIP", "Postal code", "ZIP code"] where app.textFields[label].exists {
            app.textFields[label].tap()
            app.textFields[label].typeText(label == "Postal code" ? "M5V2T6" : "10001")
            break
        }
        let hold = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Hold'")).firstMatch
        XCTAssertTrue(hold.waitForExistence(timeout: 5))
        hold.tap()

        // Held: the run starts and the live timeline fills in.
        XCTAssertTrue(app.staticTexts["Scout picked"].waitForExistence(timeout: 45), "the quest didn't start after the hold")
        XCTAssertFalse(app.buttons["Enter a card"].exists)
    }
}
