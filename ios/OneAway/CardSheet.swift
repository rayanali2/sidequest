import OneAwayKit
import StripePaymentSheet
import UIKit

/// Stripe's own card form (PaymentSheet, test mode) for holding the reward on a card someone types in.
/// Card details go to Stripe, never to OneAway. A bank check (3-D Secure) opens inside the sheet and comes
/// back through `oneaway://stripe-redirect`.
@MainActor
enum CardSheet {
    static let returnURL = "oneaway://stripe-redirect"

    enum Outcome { case held, cancelled, failed(String) }

    /// Shows the sheet for this PaymentIntent and waits until it closes. `testModeLabels` off (the demo) drops
    /// "Stripe test mode" from the sheet's title, as everywhere else in the app.
    static func present(clientSecret: String, publishableKey: String, testModeLabels: Bool = true) async -> Outcome {
        guard publishableKey.hasPrefix("pk_test_") else {
            return .failed("Only a Stripe test key is accepted here.")
        }
        guard let host = topViewController() else { return .failed("Couldn't open the card form.") }
        STPAPIClient.shared.publishableKey = publishableKey
        var configuration = PaymentSheet.Configuration()
        configuration.merchantDisplayName = testModeLabels ? "OneAway (Stripe test mode)" : "OneAway"
        configuration.returnURL = returnURL
        configuration.primaryButtonLabel = "Hold"
        configuration.style = .alwaysDark
        configuration.allowsDelayedPaymentMethods = false
        let sheet = PaymentSheet(paymentIntentClientSecret: clientSecret, configuration: configuration)
        return await withCheckedContinuation { continuation in
            sheet.present(from: host) { result in
                switch result {
                case .completed: continuation.resume(returning: .held)
                case .canceled: continuation.resume(returning: .cancelled)
                case .failed(let error): continuation.resume(returning: .failed(error.localizedDescription))
                }
            }
        }
    }

    /// The bank's check returning to the app. True if the link was Stripe's.
    static func handle(_ url: URL) -> Bool {
        StripeAPI.handleURLCallback(with: url)
    }

    private static func topViewController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive } ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var top = scene?.keyWindow?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}
