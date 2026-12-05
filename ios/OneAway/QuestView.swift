import OneAwayKit
import SwiftUI

/// A quest and its live timeline: each real step as it happens, who did it, and whether a person
/// or an AI stand-in answered. Nothing moves on its own; rows appear only for events that happened.
struct QuestView: View {
    @State var model: QuestModel
    @Environment(\.scenePhase) private var scenePhase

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

            Section {
                if model.timeline.rows.isEmpty {
                    Text(model.status == .created ? "Nothing has happened yet." : "Waiting for the first step…")
                        .foregroundStyle(.secondary)
                }
                ForEach(model.timeline.rows) { row in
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
