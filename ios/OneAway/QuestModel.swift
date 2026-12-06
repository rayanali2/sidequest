import Foundation
import Observation
import OneAwayKit

/// One quest on screen: its latest state, its live timeline, and the few things the Requester can do.
@MainActor
@Observable
final class QuestModel {
    private(set) var quest: Quest
    private(set) var timeline = Timeline()
    private(set) var connection: FeedConnection = .live
    private(set) var finished = false
    private(set) var scoutLink: ScoutLink?
    /// Why the last action didn't work, in the server's words.
    var problem: String?
    private(set) var working = false

    private let session: SessionStore
    private var feed: Task<Void, Never>?

    init(quest: Quest, session: SessionStore, startProblem: APIError? = nil) {
        self.quest = quest
        self.session = session
        self.problem = startProblem?.message
        self.needsCard = startProblem?.code == .paymentRequired || startProblem?.code == .paymentDeclined
    }

    /// The run is waiting on a card hold (Stripe test mode).
    private(set) var needsCard: Bool

    /// Whether amounts say "Stripe test mode" (off only on the stage demo).
    var testModeLabels: Bool { session.config.testModeLabels }

    /// The latest status: the log is ahead of the last fetch while events are streaming in.
    var status: QuestStatus { timeline.status ?? quest.status }

    // MARK: Live timeline

    /// Start (or resume) following the quest from the last event already held, so nothing is
    /// missed or repeated. Called when the screen appears and when the app returns to the front.
    func follow() {
        guard feed == nil, !finished else { return }
        let api = session.api
        let id = quest.id, token = quest.viewerToken, after = timeline.lastEventID
        feed = Task { [weak self] in
            for await update in api.liveEvents(id, viewerToken: token, after: after) {
                guard let self, !Task.isCancelled else { return }
                await self.apply(update)
            }
        }
    }

    /// The app went to the background: close the stream. `follow()` catches up on return.
    func pause() {
        feed?.cancel()
        feed = nil
    }

    private func apply(_ update: FeedUpdate) async {
        switch update {
        case .connection(let state):
            connection = state
        case .events(let events):
            guard timeline.merge(events) else { return }
            // Steps that change what the quest record says (who accepted, the brief, the deadline).
            if events.contains(where: { $0.type.hasPrefix("quest_") || QuestModel.refetchOn.contains($0.type) }) {
                await refresh()
            }
        case .finished:
            finished = true
            feed = nil
            await refresh()
        }
    }

    private static let refetchOn: Set<String> = [
        "scout_picked", "route_vouched", "route_accepted", "meetup_brief", "confirmed", "rescheduled",
        "payment_authorized", "payment_failed", "reward_allocated", "step_timed_out",
    ]

    func refresh() async {
        do {
            quest = try await session.api.quest(quest.id)
            if !quest.payment.blocksRun { needsCard = false }
        } catch {
            session.note(error)
        }
    }

    // MARK: Actions

    /// The one button, again: for a quest that was created but whose run didn't start.
    func start() async {
        await act {
            self.quest = try await self.session.api.run(self.quest.id)
            self.needsCard = false
        } onError: { error in
            self.needsCard = error.code == .paymentRequired || error.code == .paymentDeclined
        }
    }

    /// Stripe test mode: hold the bounty on Stripe's test Visa (4242…), then start the run.
    func holdOnTestCardAndStart() async {
        await act {
            let payment = try await self.session.api.preparePayment(self.quest.id, testCard: "pm_card_visa")
            if payment.blocksRun {
                throw APIError(status: 402, code: .paymentDeclined, message: payment.error ?? payment.message)
            }
            self.quest = try await self.session.api.run(self.quest.id)
            self.needsCard = false
        }
    }

    /// Stripe test mode, with a card typed into Stripe's own form (PaymentSheet). The backend reads the hold
    /// back from Stripe before anyone is asked, so the run starts only once Stripe says it is held.
    func holdOnCardAndStart() async {
        await act {
            let payment = try await self.session.api.preparePayment(self.quest.id)
            guard let secret = payment.clientSecret, let key = payment.publishableKey else {
                throw APIError(status: 0, code: .paymentUnavailable, message: "The card form isn't set up here (no Stripe publishable key). Use the test card.")
            }
            switch await CardSheet.present(clientSecret: secret, publishableKey: key, testModeLabels: self.testModeLabels) {
            case .cancelled:
                return
            case .failed(let reason):
                throw APIError(status: 402, code: .paymentDeclined, message: "\(reason) Nothing was held.")
            case .held:
                self.quest = try await self.session.api.run(self.quest.id)
                self.needsCard = false
            }
        }
    }

    /// "It happened." Confirming twice is one confirmation; the quest completes when the Helper confirms too.
    func confirm() async {
        await act {
            _ = try await self.session.api.confirm(self.quest.id)
            await self.refresh()
        }
    }

    /// Any time before completion. Links stop working, the card hold is released, no reward goes out.
    func cancel() async {
        await act { self.quest = try await self.session.api.cancel(self.quest.id) }
    }

    /// Returns true when the new time was saved.
    func reschedule(_ changes: Reschedule) async -> Bool {
        await act { self.quest = try await self.session.api.reschedule(self.quest.id, changes) }
        return problem == nil
    }

    /// The Scout's link, to send them yourself when email or text didn't go out.
    func loadScoutLink() async {
        scoutLink = try? await session.api.scoutLink(quest.id)
    }

    private func act(_ work: @escaping () async throws -> Void, onError: ((APIError) -> Void)? = nil) async {
        guard !working else { return }  // a double tap is one action
        working = true
        problem = nil
        defer { working = false }
        do {
            try await work()
        } catch let error as APIError {
            session.note(error)
            problem = error.message
            onError?(error)
        } catch {
            problem = "Something went wrong. Try again."
        }
    }
}
