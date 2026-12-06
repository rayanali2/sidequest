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
                        VStack(alignment: .leading, spacing: 12) {
                            Label(problem, systemImage: "wifi.exclamationmark").font(.oaSM).foregroundStyle(OA.muted)
                            Button("Try again") { Task { await load() } }
                                .buttonStyle(.oa(.secondary, arrow: false, fullWidth: false, compact: true))
                        }
                        .oaBareRow(EdgeInsets(top: 8, leading: OA.gutter, bottom: 8, trailing: OA.gutter))
                    }
                }
                if loaded && quests.isEmpty && problem == nil {
                    OAEmptyState(
                        title: "No quests yet",
                        message: "Ask for one small favor and OneAway finds the friend who knows the right person."
                    ) {
                        Button("New quest") { composing = true }.buttonStyle(.oaPrimary)
                    }
                    .oaBareRow(EdgeInsets(top: 24, leading: OA.gutter, bottom: 8, trailing: OA.gutter))
                }
                ForEach(quests) { quest in
                    NavigationLink(value: Opened(quest: quest)) { QuestRow(quest: quest) }
                        .listRowBackground(Color.clear)
                        .listRowSeparatorTint(OA.rule)
                        .listRowInsets(EdgeInsets(top: 18, leading: OA.gutter, bottom: 18, trailing: OA.gutter))
                }
            }
            .listStyle(.plain)
            .oaList(glow: true)
            .navigationDestination(isPresented: $showingFriends) { FriendsView() }
            .navigationDestination(for: Opened.self) { opened in
                QuestView(model: QuestModel(quest: opened.quest, session: session, startProblem: opened.startProblem))
            }
            .overlay { if !loaded { ProgressView().tint(OA.muted) } }
            .navigationTitle("Hi, \(me.displayName.split(separator: " ").first.map(String.init) ?? "there")")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { composing = true } label: { Label("New quest", systemImage: "plus") }
                        .foregroundStyle(OA.foreground)
                }
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Button("Friends", systemImage: "person.2") { showingFriends = true }
                        Button("Sign out", role: .destructive) { Task { await session.signOut() } }
                    } label: {
                        Image(systemName: "person.crop.circle").foregroundStyle(OA.foreground)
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
        VStack(alignment: .leading, spacing: 10) {
            Text(quest.ask)
                .oaDisplay(21, relativeTo: .title3)
                .foregroundStyle(OA.foreground)
                .lineLimit(3)
            HStack(spacing: 10) {
                StatusPill(status: quest.status)
                RewardLabel(quest: quest)
            }
        }
    }
}

/// Where a quest stands. Only "a person said yes" states use the accent; waiting is quiet, ended is quieter.
struct StatusPill: View {
    let status: QuestStatus

    var body: some View {
        HStack(spacing: 6) {
            if status.tone == .waiting {
                Circle().fill(OA.muted).frame(width: 5, height: 5).accessibilityHidden(true)
            }
            Text(status.label)
        }
        .font(.oaUI(12, .semibold, relativeTo: .caption))
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .foregroundStyle(status.tone.ink)
        .background(status.tone.fill, in: Capsule())
        .overlay(Capsule().strokeBorder(status.tone.edge, lineWidth: 1))
    }
}

/// The one place an amount is drawn in a list: always with what kind of money it is next to it.
struct RewardLabel: View {
    @Environment(SessionStore.self) private var session
    let quest: Quest

    var body: some View {
        Group {
            switch quest.rewardType {
            case .cash:
                Text(session.config.testModeLabels
                    ? "\(quest.split.total.text) · \(quest.payment.required ? "Stripe test mode" : "simulated")"
                    : quest.split.total.text)
            case .perk:
                Text(quest.perk)
            default:
                Text("Free")
            }
        }
        .font(.oaXS)
        .foregroundStyle(OA.quiet)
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

    enum Tone {
        case waiting, yes, ended

        var ink: Color {
            switch self {
            case .waiting: OA.foreground
            case .yes: OA.accent
            case .ended: OA.quiet
            }
        }

        var fill: Color {
            switch self {
            case .waiting: OA.surfaceRaised
            case .yes: OA.accentWash
            case .ended: .clear
            }
        }

        var edge: Color {
            switch self {
            case .waiting: OA.rule
            case .yes: OA.accent.opacity(0.35)
            case .ended: OA.rule
            }
        }
    }

    var tone: Tone {
        switch self {
        case .accepted, .checkedIn, .completed: .yes
        case .cancelled, .expired: .ended
        default: .waiting
        }
    }
}
