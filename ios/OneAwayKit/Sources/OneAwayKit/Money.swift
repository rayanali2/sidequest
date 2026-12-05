import Foundation

/// Money is integer cents plus a currency code, exactly as the server sends it. Never a Double.
public struct Money: Equatable, Sendable {
    public let cents: Int
    public let currency: String

    public init(cents: Int, currency: String) {
        self.cents = cents
        self.currency = currency
    }

    /// "$16.00 CAD". Built from the integers, so it can't pick up a rounding error.
    public var text: String {
        let dollars = cents / 100
        let grouped = NumberFormatter.localizedString(from: NSNumber(value: dollars), number: .decimal)
        return "$\(grouped).\(String(format: "%02d", cents % 100)) \(currency)"
    }

    /// Parses what a person typed ("20", "25.5", "$25.55") into cents. Nil if it isn't an amount.
    public static func cents(fromTyped text: String) -> Int? {
        let cleaned = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "$", with: "")
            .replacingOccurrences(of: ",", with: "")
        guard !cleaned.isEmpty else { return nil }
        let parts = cleaned.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count <= 2, let dollars = Int(parts[0].isEmpty ? "0" : parts[0]), dollars >= 0 else { return nil }
        var fraction = parts.count == 2 ? String(parts[1]) : ""
        guard fraction.count <= 2, fraction.allSatisfy(\.isNumber) else { return nil }
        while fraction.count < 2 { fraction += "0" }
        return dollars * 100 + (Int(fraction) ?? 0)
    }
}
