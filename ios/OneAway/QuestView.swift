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
                VStack(alignment: .leading, spacing: 8) {
                    Text(model.quest.ask).font(.headline)
                    HStack(spacing: 8) {
                        StatusPill(status: model.status)
                        RewardLabel(quest: model.quest)
                    }
                    if let deadline = model.quest.deadline, !model.status.isFinal {
                        TimelineView(.periodic(from: .now, by: 1)) { context in
                            Label("\(deadline.waitingFor) · \(deadline.countdown(at: context.date))", systemImage: "timer")
                                .font(.subheadline.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(.vertical, 4)
            }

            if model.status == .created {
                startSection
            }
            if let link = model.scoutLink, model.status == .scouting || model.status == .vouched {
                Section {
                    ShareLink(item: link.scoutLink) {
                        Label("Send \(link.scout.displayName) their link", systemImage: "square.and.arrow.up")
                    }
                } footer: {
                    Text("OneAway sends it by text or email when it can. If it couldn't, send it yourself.")
                }
            }
            if let problem = model.problem, model.status != .created {
                Section { Text(problem).foregroundStyle(.red) }
            }
            meetupSection
            if model.status.isFinal {
                Section {
                    NavigationLink("Receipt") { ReceiptView(questID: model.quest.id) }
                }
            }

            Section {
                if model.timeline.rows.isEmpty {
                    Text(model.status == .created ? "Nothing has happened yet." : "Waiting for the first step…")
                        .foregroundStyle(.secondary)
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
            }
        }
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
                        Image(systemName: "ellipsis.circle")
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
            Section("Meetup") {
                LabeledContent("Helper", value: meetup.helper.displayName)
                if let brief = meetup.brief {
                    Text(brief.brief).font(.subheadline)
                }
                if model.quest.mode == .remote, let link = URL(string: model.quest.callLink), !model.quest.callLink.isEmpty {
                    Link(destination: link) { Label("Open the call", systemImage: "video") }
                }
                if model.quest.needsCheckin {
                    Button {
                        showingCheckin = true
                    } label: {
                        Label("Show check-in code", systemImage: "qrcode")
                    }
                }
                if model.quest.canConfirm {
                    Button {
                        Task { await model.confirm() }
                    } label: {
                        Label("It happened", systemImage: "checkmark.circle.fill")
                    }
                    .disabled(model.working)
                    if meetup.helperConfirmed {
                        Text("\(meetup.helper.displayName) confirmed. Waiting for you.").font(.footnote).foregroundStyle(.secondary)
                    }
                } else if meetup.requesterConfirmed && !meetup.helperConfirmed {
                    Label("You confirmed. Waiting for \(meetup.helper.displayName) to confirm.", systemImage: "hourglass")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    @ViewBuilder
    private var startSection: some View {
        Section {
            if let problem = model.problem {
                Text(problem).foregroundStyle(model.needsCard ? Color.primary : Color.red)
            }
            if model.needsCard {
                Button {
                    Task { await model.holdOnTestCardAndStart() }
                } label: {
                    Label("Hold \(model.quest.split.total.text) on Stripe's test card", systemImage: "creditcard")
                }
                .disabled(model.working)
            } else {
                Button {
                    Task { await model.start() }
                } label: {
                    Label("Find my person", systemImage: "paperplane.fill")
                }
                .disabled(model.working)
            }
        } footer: {
            if model.needsCard {
                Text("Stripe test mode: no real card and no real money. The hold is charged only when you both confirm, and released if the quest is cancelled.")
            } else {
                Text("This quest hasn't been sent yet.")
            }
        }
    }
}

struct TimelineRowView: View {
    let row: TimelineRow

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle()
                .fill(row.weight == .minor ? Color.secondary.opacity(0.4) : row.byStandIn ? .purple : .accentColor)
                .frame(width: 9, height: 9)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(row.title).font(row.weight == .minor ? .subheadline : .subheadline.weight(.semibold))
                    if row.byStandIn { StandInBadge() }
                    Spacer()
                    Text(row.time, style: .time).font(.caption).foregroundStyle(.secondary)
                }
                if !row.detail.isEmpty {
                    Text(row.detail).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Shown on every step an AI stand-in handled. One component, so no screen can forget the label.
struct StandInBadge: View {
    var body: some View {
        Text("AI stand-in")
            .font(.caption2.weight(.bold))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Color.purple.opacity(0.15), in: Capsule())
            .foregroundStyle(.purple)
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
            case .live: Label("Live", systemImage: "dot.radiowaves.left.and.right").labelStyle(.titleAndIcon)
            case .reconnecting: Label("Reconnecting…", systemImage: "arrow.triangle.2.circlepath")
            case .polling: Label("Slow connection", systemImage: "wifi.exclamationmark")
            }
        }
    }
}
