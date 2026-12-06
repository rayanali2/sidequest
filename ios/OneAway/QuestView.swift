import OneAwayKit
import SwiftUI

/// A quest, as the web's stage tells it: one headline for this moment, the route (you, the Scout, the Helper), one
/// line, and the one action that applies now. The log of what happened is behind "More".
struct QuestView: View {
    @State var model: QuestModel
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var showingCheckin = false
    @State private var showingMore = false
    @State private var rescheduling = false
    @State private var confirmingCancel = false
    @State private var afterMore: (() -> Void)?
    @State private var friendPhotos: [Int: String] = [:]
    @State private var flood = 0

    private var me: Me? {
        if case .signedIn(let me) = session.state { return me }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            OATopBar(onBack: { dismiss() })
            Spacer(minLength: 24)
            VStack(alignment: .leading, spacing: 28) {
                Text(headline)
                    .oaHeadline(39)
                    .foregroundStyle(model.yes ? OA.accent : OA.foreground)
                    .accessibilityIdentifier("quest-headline")
                    .accessibilityAddTraits(.isHeader)
                OARoute(people: route)
                line
            }
            .padding(.top, 8)
            Spacer(minLength: 24)
            actions
        }
        .padding(.horizontal, OA.gutter)
        .padding(.bottom, 12)
        .background(OABackdrop(glow: false))
        .toolbar(.hidden, for: .navigationBar)
        .oaYesFlood(flood)
        .sheet(isPresented: $showingCheckin) { CheckinView(model: model) }
        .sheet(isPresented: $showingMore, onDismiss: { afterMore?(); afterMore = nil }) {
            QuestMore(
                model: model,
                reschedule: { afterMore = { model.problem = nil; rescheduling = true }; showingMore = false },
                cancel: { afterMore = { confirmingCancel = true }; showingMore = false }
            )
        }
        .sheet(isPresented: $rescheduling) { RescheduleView(model: model) }
        .confirmationDialog("Cancel this quest?", isPresented: $confirmingCancel, titleVisibility: .visible) {
            Button("Cancel quest", role: .destructive) { Task { await model.cancel() } }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("Everyone's link stops working and they're told. No reward goes out, and any card hold is released.")
        }
        .task {
            model.follow()
            await model.loadScoutLink()
            friendPhotos = await loadPhotos()
        }
        .onChange(of: model.status) { old, new in
            Task { await model.loadScoutLink() }
            // The yes lands once, as it happens: never when a quest that was already accepted is opened again.
            if new == .accepted, old == .scouting || old == .vouched { flood += 1 }
        }
        .onChange(of: scenePhase) { _, phase in
            // Close the stream in the background; reconnect and catch up on return.
            if phase == .active { model.follow() } else if phase == .background { model.pause() }
        }
        .onDisappear { model.pause() }
    }

    // MARK: The moment

    private var scoutFirst: String? { model.scout?.name.split(separator: " ").first.map(String.init) }
    private var helperFirst: String? { model.helperName?.split(separator: " ").first.map(String.init) }

    private var headline: String {
        switch model.status {
        case .created: return model.needsCard ? "Hold the reward." : "Ready to ask."
        case .scouting:
            return scoutFirst.map { "Asking \($0)." } ?? "Finding a Scout."
        case .vouched: return helperFirst.map { "Asking \($0)." } ?? scoutFirst.map { "\($0) picked someone." } ?? "Asking the Helper."
        case .accepted: return helperFirst.map { "\($0) said yes." } ?? "Said yes."
        case .checkedIn: return "Checked in."
        case .completed: return "One hop away."
        case .cancelled: return "Quest cancelled."
        case .expired: return "No one answered in time."
        case .unknown: return "On its way."
        }
    }

    private var route: [RoutePerson] {
        let status = model.status
        let scoutKnown = model.scout != nil
        let scoutReached = scoutKnown && (model.timeline.scoutIsDone || [.vouched, .accepted, .checkedIn, .completed].contains(status))
        let helperKnown = model.helperName != nil
        let requesterName = me?.displayName ?? "You"
        return [
            RoutePerson(id: "you", name: requesterName, photo: me?.photoUrl, reached: true),
            RoutePerson(
                id: "scout", name: model.scout?.name ?? "", photo: model.scout?.id.flatMap { friendPhotos[$0] },
                known: scoutKnown, reached: scoutReached
            ),
            RoutePerson(id: "helper", name: model.helperName ?? "", photo: nil, known: helperKnown, reached: model.yes),
        ]
    }

    /// One line under the route: the problem if there is one; after the yes the words of the person who vouched;
    /// before it the clock, or the ask.
    @ViewBuilder
    private var line: some View {
        if let problem = model.problem, model.status != .created || !model.needsCard {
            Text(problem).font(.oaLG).foregroundStyle(OA.warn)
        } else if let meetup = model.quest.meetup, meetup.requesterConfirmed, !model.status.isFinal {
            Text("You confirmed. Waiting for \(meetup.helper.displayName).")
                .font(.oaLG).foregroundStyle(OA.muted)
        } else if model.yes, let vouch = model.vouch {
            Text("“\(vouch)”").oaQuoteLine(20).foregroundStyle(OA.foreground)
        } else if let deadline = model.quest.deadline, !model.status.isFinal, !model.yes {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                Text(deadlineText(deadline, at: context.date)).font(.oaLG.monospacedDigit()).foregroundStyle(OA.muted)
            }
        } else if let problem = model.problem {
            Text(problem).font(.oaLG).foregroundStyle(OA.foreground)
        } else {
            Text(model.quest.ask).font(.oaLG).foregroundStyle(OA.muted)
        }
    }

    private func deadlineText(_ deadline: Deadline, at now: Date) -> String {
        let seconds = max(Int(deadline.dueAt.timeIntervalSince(now).rounded(.up)), 0)
        let span = seconds >= 60 ? "\((seconds + 59) / 60) min" : "\(seconds) s"
        switch deadline.step {
        case .scout: return "\(scoutFirst ?? "The Scout") has \(span)"
        case .helper: return "\(helperFirst ?? "The Helper") has \(span)"
        case .checkin: return "Check in within \(span)"
        case .noShow: return "Expires in \(span) if nobody checks in"
        case .unknown: return "\(span) left"
        }
    }

    // MARK: The one action

    @ViewBuilder
    private var actions: some View {
        VStack(spacing: 6) {
            action
            if !model.status.isFinal || model.status == .created {
                Button("More") { showingMore = true }.buttonStyle(.oaLink).frame(minHeight: 44)
            } else {
                Color.clear.frame(height: 44)
            }
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private var action: some View {
        let status = model.status
        if status == .created {
            if model.needsCard {
                Button("Hold \(model.quest.split.total.text)") {
                    Task { await model.testModeLabels ? model.holdOnCardAndStart() : model.holdOnTestCardAndStart() }
                }
                .buttonStyle(.oaPrimary).disabled(model.working)
                // Stripe's own card form needs the real Stripe; the stage runs on a local stand-in.
                if model.testModeLabels {
                    Button("Use Stripe's test card") { Task { await model.holdOnTestCardAndStart() } }
                        .buttonStyle(.oaLink).disabled(model.working)
                }
            } else {
                Button("Find my person") { Task { await model.start() } }
                    .buttonStyle(.oaPrimary).disabled(model.working)
            }
        } else if status.isFinal {
            NavigationLink { ReceiptView(questID: model.quest.id) } label: { Text("Receipt") }
                .buttonStyle(.oaPrimary)
        } else if model.quest.canConfirm {
            Button("It happened") { Task { await model.confirm() } }
                .buttonStyle(.oaPrimary).disabled(model.working)
            callLink
        } else if model.quest.needsCheckin {
            Button("Show check-in code") { showingCheckin = true }.buttonStyle(.oaPrimary)
            callLink
        } else if let link = model.scoutLink, status == .scouting || status == .vouched, !model.timeline.scoutIsDone {
            ShareLink(item: link.scoutLink) { Text("Send \(link.scout.displayName.split(separator: " ").first.map(String.init) ?? "them") their link") }
                .buttonStyle(.oaPrimary)
        } else {
            callLink
        }
    }

    @ViewBuilder
    private var callLink: some View {
        if model.quest.mode == .remote, let url = URL(string: model.quest.callLink), !model.quest.callLink.isEmpty {
            Link(destination: url) { Text("Open the call") }.buttonStyle(.oaLink)
        }
    }

    private func loadPhotos() async -> [Int: String] {
        guard let friends = try? await session.api.friends() else { return [:] }
        return friends.reduce(into: [:]) { photos, friendship in
            if let photo = friendship.friend.photoUrl, !photo.isEmpty { photos[friendship.friend.id] = photo }
        }
    }
}
