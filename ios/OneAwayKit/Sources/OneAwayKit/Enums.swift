import Foundation

/// A string enum that never fails to decode: a value this build doesn't know becomes `.unknown`,
/// so a new status from the backend can't crash or blank a screen.
public protocol UnknownCaseDecodable: RawRepresentable, Decodable, Sendable, Hashable where RawValue == String {
    static var unknown: Self { get }
}

public extension UnknownCaseDecodable {
    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Self(rawValue: raw) ?? .unknown
    }
}

public enum QuestStatus: String, UnknownCaseDecodable {
    case created = "CREATED", scouting = "SCOUTING", vouched = "VOUCHED", accepted = "ACCEPTED"
    case checkedIn = "CHECKED_IN", completed = "COMPLETED", cancelled = "CANCELLED", expired = "EXPIRED"
    case unknown

    public var isFinal: Bool { self == .completed || self == .cancelled || self == .expired }
}

public enum QuestMode: String, UnknownCaseDecodable, Encodable {
    case inPerson = "IRL", remote = "REMOTE", unknown
}

public enum RewardType: String, UnknownCaseDecodable, Encodable {
    case cash = "CASH", free = "FREE", perk = "PERK", unknown
}

public enum PaymentStatus: String, UnknownCaseDecodable {
    case none = "NONE", requiresPayment = "REQUIRES_PAYMENT", authorized = "AUTHORIZED", captured = "CAPTURED"
    case released = "RELEASED", failed = "FAILED", unknown
}

public enum ShareStatus: String, UnknownCaseDecodable {
    case pending = "PENDING", allocated = "ALLOCATED", unclaimed = "UNCLAIMED", transferred = "TRANSFERRED"
    case failed = "FAILED", reversed = "REVERSED", void = "VOID"
    /// An AI stand-in answered for this person, so the share isn't given (and isn't charged).
    case withheld = "WITHHELD"
    case unknown
}

public enum ActorKind: String, UnknownCaseDecodable {
    case human = "HUMAN", ai = "AI", standIn = "STAND_IN", system = "SYSTEM", unknown
}

public enum FriendshipStatus: String, UnknownCaseDecodable {
    case pending = "PENDING", confirmed = "CONFIRMED", removed = "REMOVED", unknown
}

public enum DeadlineStep: String, UnknownCaseDecodable {
    case scout = "SCOUT", helper = "HELPER", checkin = "CHECKIN"
    /// Nobody has checked in; the quest expires at the deadline unless someone does.
    case noShow = "NO_SHOW"
    case unknown
}
