import OneAwayKit
import SwiftUI

/// The Requester's quests, newest first.
struct HomeView: View {
    @Environment(SessionStore.self) private var session
    let me: Me

    @State private var quests: [Quest] = []
    @State private var loaded = false
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                if let problem {
                    Section {
                        Label(problem, systemImage: "wifi.exclamationmark").foregroundStyle(.secondary)
                        Button("Try again") { Task { await load() } }
                    }
                }
                if loaded && quests.isEmpty && problem == nil {
                    ContentUnavailableView(
                        "No quests yet", systemImage: "point.3.connected.trianglepath.dotted",
                        description: Text("Ask for one small favor and OneAway finds the friend who knows the right person.")
                    )
                }
                ForEach(quests) { quest in
                    QuestRow(quest: quest)
                }
            }
            .overlay { if !loaded { ProgressView() } }
            .navigationTitle("Hi, \(me.displayName.split(separator: " ").first.map(String.init) ?? "there")")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("Sign out", role: .destructive) { Task { await session.signOut() } }
                    } label: {
                        Image(systemName: "person.crop.circle")
                    }
                    .accessibilityLabel("Account")
                }
            }
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func load() async {
        do {
            quests = try await session.api.quests()
            problem = nil
        } catch {
            session.note(error)
            problem = (error as? APIError)?.message ?? "Couldn't load your quests."
        }
        loaded = true
    }
}

struct QuestRow: View {
    let quest: Quest

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(quest.ask).font(.body).lineLimit(2)
            HStack(spacing: 8) {
                StatusPill(status: quest.status)
                RewardLabel(quest: quest)
            }
        }
        .padding(.vertical, 4)
    }
}

struct StatusPill: View {
    let status: QuestStatus

    var body: some View {
        Text(status.label)
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(status.tint.opacity(0.15), in: Capsule())
            .foregroundStyle(status.tint)
    }
}

/// The one place an amount is drawn in a list: always with what kind of money it is next to it.
struct RewardLabel: View {
    let quest: Quest

    var body: some View {
        switch quest.rewardType {
        case .cash:
            Text("\(quest.split.total.text) · \(quest.payment.required ? "Stripe test mode" : "simulated")")
                .font(.caption)
                .foregroundStyle(.secondary)
        case .perk:
            Text(quest.perk).font(.caption).foregroundStyle(.secondary)
        default:
            Text("Free").font(.caption).foregroundStyle(.secondary)
        }
    }
}

extension QuestStatus {
    var label: String {
        switch self {
        case .created: "Not sent yet"
        case .scouting: "Finding a Scout"
        case .vouched: "Waiting for the Helper"
        case .accepted: "Accepted"
        case .checkedIn: "Checked in"
        case .completed: "Completed"
        case .cancelled: "Cancelled"
        case .expired: "Expired"
        case .unknown: "In progress"
        }
    }

    var tint: Color {
        switch self {
        case .completed: .green
        case .cancelled, .expired: .secondary
        case .accepted, .checkedIn: .blue
        default: .orange
        }
    }
}
