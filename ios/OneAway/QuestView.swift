import OneAwayKit
import SwiftUI

/// A quest and its live timeline: each real step as it happens, who did it, and whether a person
/// or an AI stand-in answered. Nothing moves on its own; rows appear only for events that happened.
struct QuestView: View {
    @State var model: QuestModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var showingCheckin = false
    @State private var rescheduling = false
    @State private var confirmingCancel = false

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 12) {
                    Text(model.quest.ask).oaDisplay(28, relativeTo: .title).foregroundStyle(OA.foreground)
                    HStack(spacing: 10) {
                        StatusPill(status: model.status)
                        RewardLabel(quest: model.quest)
                    }
                    if let deadline = model.quest.deadline, !model.status.isFinal {
                        TimelineView(.periodic(from: .now, by: 1)) { context in
                            Label("\(deadline.waitingFor) · \(deadline.countdown(at: context.date))", systemImage: "timer")
                                .font(.oaSM.monospacedDigit())
                                .foregroundStyle(OA.muted)
                        }
                    }
                }
                .oaBareRow(EdgeInsets(top: 4, leading: 2, bottom: 8, trailing: 0))  // 2: room for the pill's edge
            }

            if model.status == .created {
                startSection
            }
            // Only while the Scout still has a step: once they sent the invite on, their link has nothing left to do.
            if let link = model.scoutLink, model.status == .scouting || model.status == .vouched, !model.timeline.scoutIsDone {
                Section {
                    ShareLink(item: link.scoutLink) {
                        Text("Send \(link.scout.displayName) their link")
                    }
                    .buttonStyle(.oaSecondary)
                    .oaBareRow()
                } footer: {
                    Text("OneAway sends it by text or email when it can. If it couldn't, send it yourself.")
                        .font(.oaXS).foregroundStyle(OA.quiet)
                }
            }
            if let problem = model.problem, model.status != .created {
                Section { Text(problem).font(.oaSM).foregroundStyle(OA.warn) }.oaRow()
            }
            meetupSection
            if model.status.isFinal {
                Section {
                    NavigationLink("Receipt") { ReceiptView(questID: model.quest.id) }
                        .font(.oaUI(17, .medium))
                }
                .oaRow()
            }

            Section {
                if model.timeline.rows.isEmpty {
                    Text(model.status == .created ? "Nothing has happened yet." : "Waiting for the first step…")
                        .font(.oaSM)
                        .foregroundStyle(OA.muted)
                }
                // Newest first: the step that just happened is always on screen, without scrolling.
                ForEach(model.timeline.rows.reversed()) { row in
                    TimelineRowView(row: row)
                }
            } header: {
                HStack {
                    Text("Timeline")
                    Spacer()
                    ConnectionLabel(connection: model.connection, finished: model.finished)
                }
                .font(.oaUI(13, .medium, relativeTo: .footnote))
                .foregroundStyle(OA.quiet)
                .textCase(nil)
            }
            .oaRow()
        }
        .oaList()
        .navigationTitle("Quest")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !model.status.isFinal {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        if model.status != .checkedIn && model.status != .created {
                            Button("Reschedule", systemImage: "calendar") {
                                model.problem = nil
                                rescheduling = true
                            }
                        }
                        Button("Cancel quest", systemImage: "xmark.circle", role: .destructive) { confirmingCancel = true }
                    } label: {
                        Image(systemName: "ellipsis.circle").foregroundStyle(OA.foreground)
                    }
                    .accessibilityLabel("More")
                }
            }
        }
        .confirmationDialog("Cancel this quest?", isPresented: $confirmingCancel, titleVisibility: .visible) {
            Button("Cancel quest", role: .destructive) { Task { await model.cancel() } }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("Everyone's link stops working and they're told. No reward goes out, and any card hold is released.")
        }
        .sheet(isPresented: $showingCheckin) { CheckinView(model: model) }
        .sheet(isPresented: $rescheduling) { RescheduleView(model: model) }
        .refreshable { await model.refresh() }
        .task {
            model.follow()
            await model.loadScoutLink()
        }
        .onChange(of: model.status) { _, _ in Task { await model.loadScoutLink() } }
        .onChange(of: scenePhase) { _, phase in
            // Close the stream in the background; reconnect and catch up on return.
            if phase == .active { model.follow() } else if phase == .background { model.pause() }
        }
        .onDisappear { model.pause() }
    }

    /// Once a Helper has said yes: who, where and when, then check in (in person) and confirm.
    @ViewBuilder
    private var meetupSection: some View {
        if let meetup = model.quest.meetup, !model.status.isFinal {
            Section {
                LabeledContent("Helper", value: meetup.helper.displayName)
                if let brief = meetup.brief {
                    Text(brief.brief).font(.oaSM).foregroundStyle(OA.muted)
                }
            } header: {
                OAHeader("Meetup")
            }
            .oaRow()

            Section {
                if model.quest.mode == .remote, let link = URL(string: model.quest.callLink), !model.quest.callLink.isEmpty {
                    Link(destination: link) { Text("Open the call") }
                        .buttonStyle(.oaSecondary)
                        .oaBareRow()
                }
                if model.quest.needsCheckin {
                    Button("Show check-in code") { showingCheckin = true }
                        .buttonStyle(.oaSecondary)
                        .oaBareRow()
                }
                if model.quest.canConfirm {
                    Button("It happened") { Task { await model.confirm() } }
                        .buttonStyle(.oaPrimary)
                        .disabled(model.working)
                        .oaBareRow()
                    if meetup.helperConfirmed {
                        Text("\(meetup.helper.displayName) confirmed. Waiting for you.")
                            .font(.oaXS).foregroundStyle(OA.quiet)
                            .oaBareRow()
                    }
                } else if meetup.requesterConfirmed && !meetup.helperConfirmed {
                    Label("You confirmed. Waiting for \(meetup.helper.displayName) to confirm.", systemImage: "hourglass")
                        .font(.oaSM)
                        .foregroundStyle(OA.muted)
                        .oaBareRow()
                }
            }
        }
    }

    @ViewBuilder
    private var startSection: some View {
        Section {
            if let problem = model.problem {
                Text(problem)
                    .font(.oaSM)
                    .foregroundStyle(model.needsCard ? OA.foreground : OA.warn)
                    .oaBareRow()
            }
            if model.needsCard {
                Button(model.testModeLabels
                    ? "Hold \(model.quest.split.total.text) on Stripe's test card"
                    : "Hold \(model.quest.split.total.text)") {
                    Task { await model.holdOnTestCardAndStart() }
                }
                .buttonStyle(.oaPrimary)
                .disabled(model.working)
                .oaBareRow()
                // Stripe's own card form needs the real Stripe; the stage runs on a local stand-in.
                if model.testModeLabels {
                    Button("Enter a card") {
                        Task { await model.holdOnCardAndStart() }
                    }
                    .buttonStyle(.oaSecondary)
                    .disabled(model.working)
                    .oaBareRow()
                }
            } else {
                Button("Find my person") { Task { await model.start() } }
                    .buttonStyle(.oaPrimary)
                    .disabled(model.working)
                    .oaBareRow()
            }
        } footer: {
            Group {
                if model.needsCard {
                    Text(model.testModeLabels
                        ? "Stripe test mode: no real card and no real money. The hold is charged only when you both confirm, and released if the quest is cancelled."
                        : "The hold is charged only when you both confirm, and released if the quest is cancelled.")
                } else {
                    Text("This quest hasn't been sent yet.")
                }
            }
            .font(.oaXS)
            .foregroundStyle(OA.quiet)
        }
    }
}

struct TimelineRowView: View {
    let row: TimelineRow

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle()
                .fill(row.weight == .minor ? OA.controlEdge : row.byStandIn ? OA.muted : OA.accent)
                .frame(width: 7, height: 7)
                .padding(.top, 7)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(row.title)
                        .font(row.weight == .minor ? .oaSM : .oaUI(15, .semibold, relativeTo: .subheadline))
                        .foregroundStyle(row.weight == .minor ? OA.muted : OA.foreground)
                    if row.byStandIn { StandInBadge() }
                    Spacer()
                    Text(row.time, style: .time).font(.oaUI(12, relativeTo: .caption).monospacedDigit()).foregroundStyle(OA.quiet)
                }
                if !row.detail.isEmpty {
                    Text(row.detail).font(.oaXS).foregroundStyle(OA.muted)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

/// Shown on every step an AI stand-in handled. One component, so no screen can forget the label.
/// Drawn like the web's "AI" mark: quiet, outlined, never the accent.
struct StandInBadge: View {
    var body: some View {
        Text("AI stand-in")
            .font(.oaUI(11, .semibold, relativeTo: .caption2))
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .foregroundStyle(OA.muted)
            .overlay(Capsule().strokeBorder(OA.controlEdge, lineWidth: 1))
    }
}

struct ConnectionLabel: View {
    let connection: FeedConnection
    let finished: Bool

    var body: some View {
        if finished {
            EmptyView()
        } else {
            switch connection {
            case .live:
                HStack(spacing: 6) {
                    Circle().fill(OA.accent).frame(width: 6, height: 6).accessibilityHidden(true)
                    Text("Live")
                }
            case .reconnecting: Label("Reconnecting…", systemImage: "arrow.triangle.2.circlepath")
            case .polling: Label("Slow connection", systemImage: "wifi.exclamationmark")
            }
        }
    }
}
