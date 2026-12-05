import Foundation

/// The one error every screen handles. Server errors come from the API's envelope
/// `{"error": {"code", "message", "fields"}}`; `.network` and `.decoding` are raised on the device.
public struct APIError: Error, Equatable, Sendable {
    public enum Code: String, UnknownCaseDecodable {
        case validationError = "VALIDATION_ERROR"
        case unauthenticated = "UNAUTHENTICATED"
        case permissionDenied = "PERMISSION_DENIED"
        case notFound = "NOT_FOUND"
        case rateLimited = "RATE_LIMITED"
        case serverError = "SERVER_ERROR"
        case invalidTransition = "INVALID_TRANSITION"
        case linkExpired = "LINK_EXPIRED"
        case alreadyFilled = "ALREADY_FILLED"
        case pinLocked = "PIN_LOCKED"
        case checkinInvalid = "CHECKIN_INVALID"
        case checkinExpired = "CHECKIN_EXPIRED"
        case consentMissing = "CONSENT_MISSING"
        case screeningRejected = "SCREENING_REJECTED"
        case paymentRequired = "PAYMENT_REQUIRED"
        case paymentDeclined = "PAYMENT_DECLINED"
        case paymentUnavailable = "PAYMENT_UNAVAILABLE"
        /// The request never got an answer (offline, timeout).
        case network = "NETWORK"
        /// The answer didn't match what this build expects.
        case decoding = "DECODING"
        case unknown
    }

    public let status: Int
    public let code: Code
    public let message: String
    /// Field name → messages, for VALIDATION_ERROR.
    public let fields: [String: [String]]

    public init(status: Int, code: Code, message: String, fields: [String: [String]] = [:]) {
        self.status = status
        self.code = code
        self.message = message
        self.fields = fields
    }

    public static func network(_ error: Error) -> APIError {
        let offline = (error as? URLError)?.code == .notConnectedToInternet
        return APIError(
            status: 0, code: .network,
            message: offline ? "You're offline. Check your connection and try again." : "Couldn't reach OneAway. Try again."
        )
    }

    static func decoding(_ error: Error) -> APIError {
        APIError(status: 0, code: .decoding, message: "OneAway sent something this version of the app can't read.")
    }

    /// Reads the envelope; a non-JSON error page still becomes a usable error.
    static func from(status: Int, body: Data) -> APIError {
        struct Envelope: Decodable {
            struct Body: Decodable {
                let code: Code
                let message: String
                let fields: [String: [String]]?
            }
            let error: Body
        }
        if let envelope = try? JSONDecoder().decode(Envelope.self, from: body) {
            return APIError(
                status: status, code: envelope.error.code, message: envelope.error.message,
                fields: envelope.error.fields ?? [:]
            )
        }
        let code: Code = status == 401 ? .unauthenticated : status == 404 ? .notFound : .serverError
        return APIError(status: status, code: code, message: "Something went wrong (\(status)).")
    }
}

extension APIError: LocalizedError {
    public var errorDescription: String? { message }
}
