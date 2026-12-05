import Foundation

/// One line on the live timeline.
public struct TimelineRow: Identifiable, Equatable, Sendable {
    public enum Weight: Sendable { case step, minor, ending }

    public let id: Int
    public let title: String
    /// The server's own sanitized summary: no phones, emails or contact lists.
    public let detail: String
    public let time: Date
    public let actor: String
    /// An AI stand-in did this. Show the "AI stand-in" badge.
    public let byStandIn: Bool
    public let weight: Weight
}

/// The quest's event log as the app holds it: unique by id, in server order, however the events
/// arrived (stream, reconnect or polling). Rows are derived, so nothing is ever shown that didn't happen.
public struct Timeline: Equatable, Sendable {
    public private(set) var events: [QuestEvent] = []

    public init() {}

    public var lastEventID: Int { events.last?.id ?? 0 }

    /// Adds events, dropping any already held. Returns true if something new arrived.
    @discardableResult
    public mutating func merge(_ incoming: [QuestEvent]) -> Bool {
        let known = Set(events.map(\.id))
        let fresh = incoming.filter { !known.contains($0.id) }
        guard !fresh.isEmpty else { return false }
        events = (events + fresh).sorted { $0.id < $1.id }
        return true
    }

    /// The latest quest status the log shows, or nil before the first status event.
    public var status: QuestStatus? {
        for event in events.reversed() where event.type.hasPrefix("quest_") {
            let status = QuestStatus(rawValue: event.type.dropFirst("quest_".count).uppercased()) ?? .unknown
            if status != .unknown { return status }
        }
        return nil
    }

    /// The Scout's part is done: they sent the invite on to a Helper (or the Helper already said yes, and a
    /// reschedule only asks the Helper again). A Helper's no, an escalation or a new Scout makes it theirs again.
    public var scoutIsDone: Bool {
        let routing: Set<String> = [
            "scout_picked", "dispatched", "route_pending", "route_vouched", "route_forwarded",
            "route_accepted", "route_declined", "route_escalated", "route_expired",
        ]
        guard let last = events.last(where: { routing.contains($0.type) }) else { return false }
        return last.type == "route_forwarded" || last.type == "route_accepted"
    }

    public var rows: [TimelineRow] {
        events.compactMap { event in
            guard let (title, weight) = Timeline.label(for: event) else { return nil }
            return TimelineRow(
                id: event.id, title: title, detail: event.summary, time: event.timestamp, actor: event.actor,
                byStandIn: event.byStandIn, weight: weight
            )
        }
    }

    /// Step names, kept the same as the web timeline. Nil = bookkeeping the Requester doesn't need.
    static func label(for event: QuestEvent) -> (String, TimelineRow.Weight)? {
        switch event.type {
        case "quest_created": return ("Quest created", .step)
        case "scout_picked": return ("Scout picked", .step)
        case "dispatched": return ("Sent to the Scout", .step)
        case "scout_opened": return ("Scout opened the link", .minor)
        case "route_vouched": return (event.data.changed == true ? "Scout changed their pick" : "Scout vouched", .step)
        case "invite_sent": return ("Sent to the Helper", .step)
        case "helper_opened": return ("Helper opened the link", .minor)
        case "route_accepted": return ("Helper accepted", .step)
        case "meetup_brief": return ("Meetup brief", .minor)
        case "rescheduled": return ("Rescheduled", .step)
        case "quest_checked_in": return ("Checked in", .step)
        case "confirmed": return ("Confirmed", .step)
        case "quest_completed": return ("Completed", .ending)
        case "quest_cancelled": return ("Cancelled", .ending)
        case "quest_expired": return ("Expired", .ending)
        case "reward_allocated": return ("Reward split", .step)
        case "reward_voided": return ("No reward paid", .step)
        case "reward_transferred": return ("Reward sent", .step)
        case "reward_unclaimed": return ("Reward waiting to be claimed", .minor)
        case "reward_transfer_failed": return ("Reward delayed", .minor)
        case "payment_authorized": return ("Card hold placed", .step)
        case "payment_captured": return ("Card charged", .step)
        case "payment_released": return ("Card hold released", .step)
        case "payment_failed": return ("Card declined", .step)
        case "stand_in_reply": return ("AI stand-in answered", .step)
        case "takeover": return ("Answered in person", .step)
        case "step_timed_out": return ("No answer in time", .minor)
        case "route_declined", "route_escalated": return ("Trying another Scout", .step)
        case "no_fit": return ("No one fits yet", .step)
        case "opted_out": return ("Someone asked not to be contacted", .minor)
        case "send_failed": return ("Couldn't send the invite", .minor)
        case "outcome_summary": return ("Summary", .minor)
        case "agent_step": return ("QuestMaster is looking", .minor)
        case "notified": return ("Reminder sent", .minor)
        case "screened", "ai_call", "ai_fallback_used", "vouch_checked", "enrichment_batch",
             "quest_scouting", "quest_vouched", "quest_accepted", "route_pending", "route_forwarded", "route_expired":
            return nil
        default:
            // A step this build doesn't know: still shown, in the server's words, never dropped.
            let words = event.type.replacingOccurrences(of: "_", with: " ")
            return (words.prefix(1).uppercased() + words.dropFirst(), .minor)
        }
    }
}

/// When to stream and when to poll. Venue Wi-Fi drops: after a few failed connections the feed polls
/// (which works through almost anything) and tries the stream again later.
public struct FeedPolicy: Equatable, Sendable {
    public enum Mode: Equatable, Sendable { case streaming, polling }

    public static let failuresBeforePolling = 3
    public static let pollInterval: TimeInterval = 2
    public static let retryStreamAfter: TimeInterval = 30

    public private(set) var mode: Mode = .streaming
    public private(set) var failures = 0
    private var polledFor: TimeInterval = 0

    public init() {}

    /// An event arrived over the stream: the connection is good.
    public mutating func streamDelivered() { failures = 0 }

    /// The stream dropped or never connected. Returns how long to wait before the next try.
    public mutating func streamFailed() -> TimeInterval {
        failures += 1
        if failures >= FeedPolicy.failuresBeforePolling {
            mode = .polling
            polledFor = 0
            return 0
        }
        return min(pow(2, Double(failures - 1)), 8)  // 1 s, 2 s, then polling
    }

    /// One poll finished. After a while, give the stream another chance.
    public mutating func polled() {
        polledFor += FeedPolicy.pollInterval
        if polledFor >= FeedPolicy.retryStreamAfter {
            mode = .streaming
            failures = FeedPolicy.failuresBeforePolling - 1  // one failure sends it straight back to polling
        }
    }
}

/// What the live feed tells the screen.
public enum FeedUpdate: Equatable, Sendable {
    case events([QuestEvent])
    case connection(FeedConnection)
    /// The quest is over and every event has arrived.
    case finished
}

public enum FeedConnection: Equatable, Sendable { case live, reconnecting, polling }

public extension APIClient {
    /// The quest's events from `after` onward, for as long as the task lives: stream, reconnect with
    /// `Last-Event-ID`, fall back to polling, and stop when the server says the log is complete.
    func liveEvents(
        _ id: UUID, viewerToken: String, after: Int = 0,
        sleep: @escaping @Sendable (TimeInterval) async -> Void = { try? await Task.sleep(for: .seconds($0)) }
    ) -> AsyncStream<FeedUpdate> {
        AsyncStream { continuation in
            let task = Task {
                var last = after
                var policy = FeedPolicy()
                while !Task.isCancelled {
                    switch policy.mode {
                    case .streaming:
                        var delivered = false
                        do {
                            for try await item in eventStream(id, viewerToken: viewerToken, lastEventID: last) {
                                if !delivered {
                                    delivered = true
                                    policy.streamDelivered()
                                    continuation.yield(.connection(.live))
                                }
                                switch item {
                                case .event(let event):
                                    last = max(last, event.id)
                                    continuation.yield(.events([event]))
                                case .ended:
                                    continuation.yield(.finished)
                                    continuation.finish()
                                    return
                                }
                            }
                            // Closed without `end` (the server's stream lifetime): reconnect from `last`.
                            if delivered { continue }
                        } catch {}
                        // Dropped, refused, or closed having sent nothing: back off, then poll if it keeps failing.
                        let wait = policy.streamFailed()
                        continuation.yield(.connection(policy.mode == .polling ? .polling : .reconnecting))
                        if wait > 0 { await sleep(wait) }
                    case .polling:
                        if let page = try? await events(id, after: last) {
                            if !page.events.isEmpty { continuation.yield(.events(page.events)) }
                            last = max(last, page.lastId)
                            if page.done {
                                continuation.yield(.finished)
                                continuation.finish()
                                return
                            }
                        }
                        await sleep(FeedPolicy.pollInterval)
                        policy.polled()
                    }
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
