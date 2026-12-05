import Foundation

// Shapes from contract/openapi.yaml, for the endpoints the Requester app uses. Decoded with
// snake_case keys and ISO 8601 dates (see `OneAwayJSON`). The fixtures in Tests/ are real responses.

public struct Me: Decodable, Sendable, Equatable {
    public let id: Int
    public let displayName: String
    public let email: String
    public let phone: String
    public let photoUrl: String
    public let enrichmentAllowed: Bool
    public let hasPayoutAccount: Bool
}

public struct Person: Decodable, Sendable, Equatable, Identifiable {
    public let id: Int
    public let displayName: String
    public let photoUrl: String?
}

public struct Friendship: Decodable, Sendable, Equatable, Identifiable {
    public let id: Int
    public let status: FriendshipStatus
    public let friend: Person
    public let iConfirmed: Bool
    public let theyConfirmed: Bool
    public let awaitingMyConfirmation: Bool
    public let theyAllowRouting: Bool
    public let iAllowRouting: Bool

    /// Could be picked as a Scout for my quests: confirmed both ways and lets me route through them.
    public var canScoutForMe: Bool { status == .confirmed && theyAllowRouting }
}

public struct FriendInvite: Decodable, Sendable, Equatable {
    public let token: String
    public let url: URL
}

public struct Split: Decodable, Sendable, Equatable {
    public let totalCents: Int
    public let helperCents: Int
    public let scoutCents: Int
    public let currency: String
    public let helperSharePct: Int
    public let simulated: Bool

    public var helper: Money { Money(cents: helperCents, currency: currency) }
    public var scout: Money { Money(cents: scoutCents, currency: currency) }
    public var total: Money { Money(cents: totalCents, currency: currency) }

    /// The split shown while typing, by the server's rule: the Scout's share is rounded down to a whole
    /// cent and the Helper keeps the rest, so the parts always add up. The server's answer replaces it.
    public static func preview(totalCents: Int, currency: String, helperSharePct: Int = 80) -> Split {
        let scout = totalCents * (100 - helperSharePct) / 100
        return Split(
            totalCents: totalCents, helperCents: totalCents - scout, scoutCents: scout, currency: currency,
            helperSharePct: helperSharePct, simulated: true
        )
    }
}

public struct Share: Decodable, Sendable, Equatable {
    public let role: String
    public let amountCents: Int
    public let currency: String
    public let simulated: Bool
    public let status: ShareStatus
    public let transferId: String?
    public let label: String
}

public struct Payment: Decodable, Sendable, Equatable {
    public let required: Bool
    public let status: PaymentStatus
    public let testMode: Bool
    public let amountCents: Int
    public let currency: String
    public let intentId: String?
    public let error: String?
    public let message: String
    public let label: String
    public let shares: [Share]
    /// Only on the Requester's own /payment endpoint, and only while a card is still needed.
    public let clientSecret: String?
    public let publishableKey: String?

    /// The run can't start until a card is held.
    public var blocksRun: Bool { required && status != .authorized && status != .captured }
}

public struct MeetupBrief: Decodable, Sendable, Equatable {
    public let brief: String
    public let landmark: String?
    public let time: String?
    public let source: String?
}

public struct Meetup: Decodable, Sendable, Equatable {
    public struct Helper: Decodable, Sendable, Equatable { public let displayName: String }
    public let helper: Helper
    public let brief: MeetupBrief?
    public let checkedInAt: Date?
    public let requesterConfirmed: Bool
    public let helperConfirmed: Bool
}

public struct Deadline: Decodable, Sendable, Equatable {
    public let step: DeadlineStep
    public let dueAt: Date

    /// "0:23" until the step times out; "0:00" once it has. Counted from the server's real deadline.
    public func countdown(at now: Date) -> String {
        let seconds = max(Int(dueAt.timeIntervalSince(now).rounded(.up)), 0)
        return "\(seconds / 60):\(String(format: "%02d", seconds % 60))"
    }

    public var waitingFor: String {
        switch step {
        case .scout: "Waiting for the Scout"
        case .helper: "Waiting for the Helper"
        case .checkin: "Waiting for check-in"
        case .noShow: "Expires if nobody checks in"
        case .unknown: "Waiting"
        }
    }
}

public struct Structured: Decodable, Sendable, Equatable {
    public let structuredAsk: String?
    public let qualifications: [String]?
    public let tags: [String]?
}

public struct Quest: Decodable, Sendable, Equatable, Identifiable {
    public let id: UUID
    public let ask: String
    public let criteria: String
    public let successCondition: String
    public let mode: QuestMode
    public let location: String
    public let callLink: String
    public let windowStart: Date?
    public let windowEnd: Date?
    public let durationMinutes: Int
    public let rewardType: RewardType
    public let perk: String
    public let rewardCents: Int
    public let currency: String
    public let helperSharePct: Int
    public let status: QuestStatus
    public let paymentStatus: PaymentStatus
    public let payment: Payment
    public let split: Split
    public let structured: Structured?
    public let meetup: Meetup?
    public let deadline: Deadline?
    public let standInEnabled: Bool
    public let viewerToken: String
    public let createdAt: Date

    public var needsCheckin: Bool { mode == .inPerson && status == .accepted }
    /// The Requester can confirm: after check-in in person, after the accept on a call.
    public var canConfirm: Bool {
        guard meetup?.requesterConfirmed != true else { return false }
        return mode == .remote ? status == .accepted : status == .checkedIn
    }
}

/// What the one-button form sends. Amounts are integer cents.
public struct QuestDraft: Encodable, Sendable, Equatable {
    public var ask: String
    public var criteria: String = ""
    public var successCondition: String = ""
    public var mode: QuestMode = .inPerson
    public var location: String = ""
    public var callLink: String = ""
    public var windowStart: Date?
    public var windowEnd: Date?
    public var durationMinutes: Int = 5
    public var rewardType: RewardType = .free
    public var perk: String = ""
    public var rewardCents: Int = 0
    public var currency: String = "CAD"
    /// Same key, same quest: a double tap or a retry never makes a second one.
    public var idempotencyKey: String

    public init(ask: String, idempotencyKey: String = UUID().uuidString) {
        self.ask = ask
        self.idempotencyKey = idempotencyKey
    }
}

/// Only the fields being changed are sent.
public struct Reschedule: Encodable, Sendable, Equatable {
    public var windowStart: Date?
    public var windowEnd: Date?
    public var location: String?
    public var callLink: String?

    public init(windowStart: Date? = nil, windowEnd: Date? = nil, location: String? = nil, callLink: String? = nil) {
        self.windowStart = windowStart
        self.windowEnd = windowEnd
        self.location = location
        self.callLink = callLink
    }
}

public struct ScoutLink: Decodable, Sendable, Equatable {
    public struct Scout: Decodable, Sendable, Equatable {
        public let id: Int
        public let displayName: String
    }
    public let routeId: UUID
    public let scout: Scout
    public let scoutLink: URL
}

public struct CheckinCode: Decodable, Sendable, Equatable {
    public let url: URL
    public let pin: String
    public let expiresAt: Date
    public let ttlSeconds: Int
    public let message: String
}

public struct ConfirmResult: Decodable, Sendable, Equatable {
    public let status: QuestStatus
    public let requesterConfirmed: Bool
    public let helperConfirmed: Bool
}

// MARK: - Live events

/// The parts of an event's `data` the app shows. Anything else the server adds is ignored.
public struct EventData: Decodable, Sendable, Equatable {
    public struct Named: Decodable, Sendable, Equatable {
        public let id: Int?
        public let displayName: String?
        public let title: String?
        public let company: String?
        public let reason: String?
    }
    public let standIn: Bool?
    public let method: String?
    public let step: String?
    public let channel: String?
    public let reason: String?
    public let scout: Named?
    public let helper: Named?
    public let ranked: [Named]?
    public let vouch: String?
    public let helperChoice: String?
    public let changed: Bool?
    public let source: String?
    public let helperCents: Int?
    public let scoutCents: Int?
    public let currency: String?

    public static let empty = EventData(
        standIn: nil, method: nil, step: nil, channel: nil, reason: nil, scout: nil, helper: nil, ranked: nil,
        vouch: nil, helperChoice: nil, changed: nil, source: nil, helperCents: nil, scoutCents: nil, currency: nil
    )
}

public struct QuestEvent: Decodable, Sendable, Equatable, Identifiable {
    public let id: Int
    public let type: String
    public let actor: String
    public let actorKind: ActorKind
    public let reference: String
    public let summary: String
    public let timestamp: Date
    public let data: EventData

    /// An AI stand-in did this step. Must be badged wherever the row is shown.
    public var byStandIn: Bool { actorKind == .standIn || data.standIn == true }

    enum CodingKeys: String, CodingKey { case id, type, actor, actorKind, reference, summary, timestamp, data }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        type = try c.decode(String.self, forKey: .type)
        actor = try c.decodeIfPresent(String.self, forKey: .actor) ?? ""
        actorKind = try c.decodeIfPresent(ActorKind.self, forKey: .actorKind) ?? .unknown
        reference = try c.decodeIfPresent(String.self, forKey: .reference) ?? ""
        summary = try c.decodeIfPresent(String.self, forKey: .summary) ?? ""
        timestamp = try c.decode(Date.self, forKey: .timestamp)
        // A shape this build doesn't expect in `data` must not lose the whole event.
        data = (try? c.decodeIfPresent(EventData.self, forKey: .data)) ?? .empty
    }

    public init(id: Int, type: String, actor: String = "", actorKind: ActorKind = .system, reference: String = "",
                summary: String = "", timestamp: Date = Date(timeIntervalSince1970: 0), data: EventData = .empty) {
        self.id = id
        self.type = type
        self.actor = actor
        self.actorKind = actorKind
        self.reference = reference
        self.summary = summary
        self.timestamp = timestamp
        self.data = data
    }
}

public struct EventPage: Decodable, Sendable, Equatable {
    public let events: [QuestEvent]
    public let lastId: Int
    public let questStatus: QuestStatus
    public let done: Bool
}

// MARK: - Receipt

public struct Receipt: Decodable, Sendable, Equatable {
    public struct Named: Decodable, Sendable, Equatable { public let displayName: String }

    public struct Step: Decodable, Sendable, Equatable {
        public let displayName: String
        public let byStandIn: Bool
        public let standInAnsweredFirst: Bool
        /// Helpers only: false while they've been asked but haven't answered.
        public let accepted: Bool?
        public let title: String?
        public let company: String?
        public let choice: String?
        public let choiceLabel: String?
    }

    public struct Path: Decodable, Sendable, Equatable {
        public let requester: Named
        public let scout: Step?
        public let helper: Step?
        public let reroutes: Int
        public let note: String?
    }

    public struct Outcome: Decodable, Sendable, Equatable {
        public let status: QuestStatus
        public let label: String
        public let endedAt: Date?
        public let secondsToEnd: Int?
    }

    public struct Vouch: Decodable, Sendable, Equatable {
        public let text: String
        public let byStandIn: Bool
    }

    public struct Evidence: Decodable, Sendable, Equatable {
        public let checkedInAt: Date?
        public let checkinMethod: String?
        public let requesterConfirmedAt: Date?
        public let helperConfirmedAt: Date?
        public let requesterNote: String?
        public let helperNote: String?
    }

    public struct Reward: Decodable, Sendable, Equatable {
        public let type: RewardType
        public let label: String
        public let simulated: Bool
        public let totalCents: Int
        public let currency: String
        public let allocated: Bool
        public let shares: [Share]
        public let message: String
    }

    public struct Summary: Decodable, Sendable, Equatable {
        public let text: String
        public let source: String
    }

    public let questId: UUID
    public let ask: String
    public let mode: QuestMode
    public let outcome: Outcome
    public let path: Path
    public let vouch: Vouch?
    public let evidence: Evidence
    public let reward: Reward
    public let standInUsed: Bool
    public let summary: Summary
}
