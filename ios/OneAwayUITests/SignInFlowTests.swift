import XCTest

/// Email + password sign-in, tapped for real, against the local fake Supabase (`scripts/fake-supabase.py`)
/// and a backend that trusts its tokens. Run with `make ios-ui-signin`, which starts both, builds the app
/// pointed at them and says so with FAKE_SUPABASE=1. Any other run skips, so it never makes accounts
/// in the real project that Config/Local.xcconfig may point at.
final class SignInFlowTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        guard ProcessInfo.processInfo.environment["FAKE_SUPABASE"] == "1" else {
            throw XCTSkip("Only against the fake Supabase; run `make ios-ui-signin`.")
        }
        app = XCUIApplication()
        app.launch()
        // A session an earlier run left in the simulator's Keychain opens straight to home.
        if greeting.waitForExistence(timeout: 5) { signOut() }
        if !app.textFields["Email"].waitForExistence(timeout: 10) {
            throw XCTSkip("This build has no Supabase sign-in; run `make ios-ui-signin`.")
        }
    }

    func testCreateAnAccountThenSignBackIn() throws {
        let email = "pat.\(UUID().uuidString.prefix(8).lowercased())@example.com"
        let password = "hunter22"

        shot("ios-signin")

        // Nothing to confirm by email: a new account goes straight to home.
        app.buttons["New here? Create an account"].tap()
        type(email, into: app.textFields["Email"])
        XCTAssertFalse(app.buttons["Create account"].isEnabled, "Create account is on with no password")
        type(password, into: app.secureTextFields["Password"])
        app.buttons["Create account"].tap()
        XCTAssertTrue(greeting.waitForExistence(timeout: 15), "a new account didn't reach home")

        signOut()

        // The same address can't be taken twice.
        app.buttons["New here? Create an account"].tap()
        type(email, into: app.textFields["Email"])
        type(password, into: app.secureTextFields["Password"])
        app.buttons["Create account"].tap()
        XCTAssertTrue(app.staticTexts["User already registered"].waitForExistence(timeout: 10))

        // A wrong password says so and stays on sign-in; the right one goes home.
        app.buttons["Have an account? Sign in"].tap()
        type("wrong-password", into: app.secureTextFields["Password"], replacing: true)
        app.buttons["Sign in"].tap()
        XCTAssertTrue(app.staticTexts["Invalid login credentials"].waitForExistence(timeout: 10))
        type(password, into: app.secureTextFields["Password"], replacing: true)
        app.buttons["Sign in"].tap()
        XCTAssertTrue(greeting.waitForExistence(timeout: 15), "signing back in didn't reach home")
    }

    /// Home has no greeting any more: it is the account control beside the wordmark, and the one serif line.
    private var greeting: XCUIElement { app.buttons["Account"] }

    /// After a sign-in, iOS may ask to keep the password in Passwords, a moment later and over
    /// whatever is on screen (closing an open menu).
    private func declineSavingThePassword(wait: TimeInterval) {
        let sheet = app.sheets["Save Password?"]
        if sheet.waitForExistence(timeout: wait) { sheet.buttons["Not Now"].tap() }
    }

    private func signOut() {
        for _ in 0..<3 {
            declineSavingThePassword(wait: 1)
            app.buttons["Account"].tap()
            let signOut = app.buttons["Sign out"]
            if signOut.waitForExistence(timeout: 3) {
                // The menu is still opening: wait until it can be tapped.
                let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == true"), object: signOut)
                _ = XCTWaiter.wait(for: [ready], timeout: 3)
                signOut.tap()
                break
            }
        }
        XCTAssertTrue(app.textFields["Email"].waitForExistence(timeout: 10), "signing out didn't return to sign-in")
        declineSavingThePassword(wait: 3)
    }

    /// With SCREENSHOT_DIR set (`SHOTS=folder scripts/ios-ui-signin.sh`), saves what's on screen there.
    private func shot(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"], !folder.isEmpty else { return }
        let file = URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    private func type(_ text: String, into field: XCUIElement, replacing: Bool = false) {
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        // iOS offers "Use Strong Password?" on a new-password field; a person can close it and type
        // their own, and so does the test.
        if field.elementType == .secureTextField, app.buttons["GenerateStrongPasswordButton"].waitForExistence(timeout: 2) {
            app.buttons["xmark"].tap()
            field.tap()
        }
        if replacing, let current = field.value as? String, !current.isEmpty, current != field.placeholderValue {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
        }
        field.typeText(text)
    }
}
