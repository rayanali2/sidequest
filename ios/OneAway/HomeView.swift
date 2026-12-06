import OneAwayKit
import SwiftUI

/// The web's first screen, not a list: the wordmark, the tagline, and one serif line to type the ask on. Past quests
/// sit below as plain lines.
struct HomeView: View {
    @Environment(SessionStore.self) private var session
    let me: Me

    @State private var quests: [Quest] = []
    @State private var loaded = false
    @State private var problem: String?
    @State private var composer = ComposerModel()
    @State private var showingDetails = false
    @State private var showingFriends = false
    @State private var path: [Opened] = []
    @FocusState private var typing: Bool

    /// A quest pushed onto the stack, with why its run didn't start (if it didn't).
    struct Opened: Hashable {
        let quest: Quest
        var startProblem: APIError?

        static func == (a: Opened, b: Opened) -> Bool { a.quest.id == b.quest.id }
        func hash(into hasher: inout Hasher) { hasher.combine(quest.id) }
    }

    var body: some View {
        NavigationStack(path: $path) {
            GeometryReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        OATopBar { account }
                        Spacer(minLength: 24)
                        VStack(alignment: .leading, spacing: 24) {
                            tagline
                            ComposerLine(model: composer, focused: $typing, send: send)
                            VStack(alignment: .leading, spacing: 10) {
                                Button(composer.detailsSummary) { showingDetails = true }.buttonStyle(.oaLink)
                                if let message = composer.problem ?? composer.problems(for: "ask") {
                                    Text(message).font(.oaSM).foregroundStyle(OA.warn)
                                }
                            }
                        }
                        .frame(minHeight: proxy.size.height * 0.5, alignment: .bottom)
                        pastQuests.padding(.top, 48)
                    }
                    .padding(.horizontal, OA.gutter)
                    .padding(.bottom, 32)
                    .frame(minHeight: proxy.size.height, alignment: .top)
                }
                .scrollDismissesKeyboard(.interactively)
            }
            .background(OABackdrop(glow: false))
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(isPresented: $showingFriends) { FriendsView() }
            .navigationDestination(for: Opened.self) { opened in
                QuestView(model: QuestModel(quest: opened.quest, session: session, startProblem: opened.startProblem))
            }
            .sheet(isPresented: $showingDetails) { DetailsSheet(model: composer) }
            .refreshable { await load() }
            .task { await load() }
            .onChange(of: path) { _, now in
                if now.isEmpty { Task { await load() } }  // back from a quest: its status may have moved
            }
            .task(id: session.pendingLink) { await openPendingLink() }
        }
        .environment(\.oaAskAgain) { ask in
            path = []
            composer.startOver(ask: ask)
            typing = true
        }
    }

    // MARK: Pieces

    private var account: some View {
        Menu {
            Button("Friends") { showingFriends = true }
            Button("Sign out", role: .destructive) { Task { await session.signOut() } }
        } label: {
            OAFace(name: me.displayName, photo: me.photoUrl, size: 36)
                .frame(width: 44, height: 44)
        }
        .accessibilityLabel("Account")
    }

    private var tagline: some View {
        Text("You’re closer \(Text("than you think.").foregroundStyle(OA.accent))")
            .font(.oaUI(19, .medium, relativeTo: .title3))
            .foregroundStyle(OA.muted)
    }

    @ViewBuilder
    private var pastQuests: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let problem {
                Text(problem).font(.oaSM).foregroundStyle(OA.muted).padding(.bottom, 8)
                Button("Try again") { Task { await load() } }.buttonStyle(.oaLink)
            } else if !loaded {
                HStack { Spacer(); OAWaiting(size: 44); Spacer() }
            }
            ForEach(quests) { quest in
                OARule()
                Button { path = [Opened(quest: quest)] } label: { QuestRow(quest: quest) }.buttonStyle(.plain)
            }
            if !quests.isEmpty { OARule() }
        }
    }

    // MARK: Actions

    private func send() {
        typing = false
        Task {
            guard let (quest, startProblem) = await composer.send(session) else { return }
            quests.insert(quest, at: 0)
            path = [Opened(quest: quest, startProblem: startProblem)]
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
            path = []
            typing = true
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

/// A past quest as a plain line: the ask in the serif, one quiet fact under it.
struct QuestRow: View {
    let quest: Quest

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(quest.ask)
                .font(.oaDisplay(21, relativeTo: .title3))
                .foregroundStyle(OA.foreground)
                .multilineTextAlignment(.leading)
                .lineLimit(3)
            Text(quest.status.fact).font(.oaSM).foregroundStyle(OA.quiet)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .padding(.vertical, 18)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

extension QuestStatus {
    /// Where a quest stands, in a few quiet words.
    var fact: String {
        switch self {
        case .created: "Not sent yet"
        case .scouting: "Finding a Scout"
        case .vouched: "Waiting for the Helper"
        case .accepted: "Said yes"
        case .checkedIn: "Checked in"
        case .completed: "Done"
        case .cancelled: "Cancelled"
        case .expired: "No one answered"
        case .unknown: "On its way"
        }
    }
}
