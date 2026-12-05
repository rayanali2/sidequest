import OneAwayKit
import SwiftUI

/// The Requester's quests, newest first.
struct HomeView: View {
    @Environment(SessionStore.self) private var session
    let me: Me

    @State private var quests: [Quest] = []
    @State private var loaded = false
    @State private var problem: String?
    @State private var composing = false
    @State private var showingFriends = false
    @State private var path: [Opened] = []

    /// A quest pushed onto the stack, with why its run didn't start (if it didn't).
    struct Opened: Hashable {
        let quest: Quest
        var startProblem: APIError?

        static func == (a: Opened, b: Opened) -> Bool { a.quest.id == b.quest.id }
        func hash(into hasher: inout Hasher) { hasher.combine(quest.id) }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let problem {
                    Section {
                        Label(problem, systemImage: "wifi.exclamationmark").foregroundStyle(.secondary)
                        Button("Try again") { Task { await load() } }
                    }
                }
                if loaded && quests.isEmpty && problem == nil {
                    ContentUnavailableView {
                        Label("No quests yet", systemImage: "point.3.connected.trianglepath.dotted")
                    } description: {
                        Text("Ask for one small favor and OneAway finds the friend who knows the right person.")
                    } actions: {
                        Button("New quest") { composing = true }.buttonStyle(.borderedProminent)
                    }
                }
                ForEach(quests) { quest in
                    NavigationLink(value: Opened(quest: quest)) { QuestRow(quest: quest) }
                }
            }
            .navigationDestination(isPresented: $showingFriends) { FriendsView() }
            .navigationDestination(for: Opened.self) { opened in
                QuestView(model: QuestModel(quest: opened.quest, session: session, startProblem: opened.startProblem))
            }
            .overlay { if !loaded { ProgressView() } }
            .navigationTitle("Hi, \(me.displayName.split(separator: " ").first.map(String.init) ?? "there")")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { composing = true } label: { Label("New quest", systemImage: "plus") }
                }
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Button("Friends", systemImage: "person.2") { showingFriends = true }
                        Button("Sign out", role: .destructive) { Task { await session.signOut() } }
                    } label: {
                        Image(systemName: "person.crop.circle")
                    }
                    .accessibilityLabel("Account")
                }
            }
            .refreshable { await load() }
            .task { await load() }
            .onChange(of: path) { _, now in
                if now.isEmpty { Task { await load() } }  // back from a quest: its status may have moved
            }
            .task(id: session.pendingLink) { await openPendingLink() }
            .sheet(isPresented: $composing) {
                NewQuestView { quest, startProblem in
                    quests.insert(quest, at: 0)
                    path = [Opened(quest: quest, startProblem: startProblem)]
                }
            }
        }
    }

    /// Links that open the app: `oneaway://quest/<id>` shows that quest, `oneaway://new` starts one.
    /// A link that arrived before sign-in waits in the session and is handled here.
    private func openPendingLink() async {
        guard let link = session.pendingLink else { return }
        // Cleared last: this task is keyed on the link, so clearing it first would cancel the fetch below.
        defer { session.pendingLink = nil }
        switch link.host {
        case "new":
            composing = true
        case "quest":
            guard let id = UUID(uuidString: link.lastPathComponent) else { return }
            do {
                path = [Opened(quest: try await session.api.quest(id))]
            } catch {
                session.note(error)
                problem = (error as? APIError)?.message ?? "Couldn't open that quest."
            }
        default:
            break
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
