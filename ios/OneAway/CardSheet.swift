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

    /// Shows the sheet for this PaymentIntent and waits until it closes.
    static func present(clientSecret: String, publishableKey: String) async -> Outcome {
        guard publishableKey.hasPrefix("pk_test_") else {
            return .failed("Only a Stripe test key is accepted here.")
        }
        guard let host = topViewController() else { return .failed("Couldn't open the card form.") }
        STPAPIClient.shared.publishableKey = publishableKey
        var configuration = PaymentSheet.Configuration()
        configuration.merchantDisplayName = "OneAway (Stripe test mode)"
        configuration.returnURL = returnURL
        configuration.primaryButtonLabel = "Hold"
        configuration.style = .alwaysDark
        configuration.appearance = appearance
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

    /// Stripe's sheet is Stripe's; this matches where it allows: the field, the raised surface, the lime capsule.
    private static var appearance: PaymentSheet.Appearance {
        var appearance = PaymentSheet.Appearance()
        appearance.colors.background = UIColor(OA.background)
        appearance.colors.componentBackground = UIColor(OA.surface)
        appearance.colors.componentBorder = UIColor(OA.controlEdge)
        appearance.colors.text = UIColor(OA.foreground)
        appearance.colors.textSecondary = UIColor(OA.muted)
        appearance.colors.primary = UIColor(OA.accent)
        appearance.cornerRadius = OA.radius
        appearance.primaryButton.backgroundColor = UIColor(OA.accent)
        appearance.primaryButton.textColor = UIColor(OA.onAccent)
        appearance.primaryButton.cornerRadius = OA.controlHeight / 2
        appearance.font.base = UIFont(name: OAWeight.regular.postScriptName, size: 17) ?? .systemFont(ofSize: 17)
        appearance.font.sizeScaleFactor = 1
        return appearance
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
