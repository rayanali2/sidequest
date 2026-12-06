import OneAwayKit
import SwiftUI

/// The Requester's half of making friends: share the personal link, confirm the people who accepted
/// it, and see who is ready to be a Scout. A friendship exists only when both sides confirm, so a
/// forwarded link can't create one. Only status is shown here, never anyone's contacts.
struct FriendsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss

    @State private var friends: [Friendship] = []
    @State private var invite: FriendInvite?
    @State private var loaded = false
    @State private var problem: String?
    @State private var busy: Set<Int> = []

    private var waitingOnMe: [Friendship] { friends.filter { $0.status == .pending && $0.awaitingMyConfirmation } }
    private var waitingOnThem: [Friendship] { friends.filter { $0.status == .pending && !$0.awaitingMyConfirmation } }
    private var confirmed: [Friendship] { friends.filter { $0.status == .confirmed } }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            OATopBar(onBack: { dismiss() })
            ScrollView {
                VStack(alignment: .leading, spacing: 32) {
                    Text("Your friends.").oaHeadline(37, lineHeight: 1.02, tracking: -0.024).foregroundStyle(OA.foreground)
                        .accessibilityAddTraits(.isHeader)
                        .padding(.top, 16)

                    Group {
                        if let invite {
                            ShareLink(item: invite.url, message: Text("Be my friend on OneAway, so we can help each other reach the right people.")) {
                                Text("Invite a friend")
                            }
                        } else {
                            Button("Invite a friend") {}.disabled(true)
                        }
                    }
                    .buttonStyle(.oaPrimary)

                    if let problem {
                        Text(problem).font(.oaSM).foregroundStyle(OA.warn)
                    }

                    if !waitingOnMe.isEmpty {
                        group("Waiting for you") {
                            ForEach(waitingOnMe) { friendship in
                                row(friendship.friend, detail: "Says you're friends") {
                                    Button("Ignore") { Task { await ignore(friendship) } }.buttonStyle(.oaLink)
                                    Button("Confirm") { Task { await confirm(friendship) } }
                                        .buttonStyle(.oa(.primary, arrow: false, fullWidth: false, compact: true))
                                }
                                .disabled(busy.contains(friendship.id))
                            }
                        }
                    }
                    if !confirmed.isEmpty {
                        group("Friends") {
                            ForEach(confirmed) { friendship in
                                row(friendship.friend, detail: friendship.canScoutForMe ? "Ready as a Scout" : "Hasn't set up as a Scout yet", lit: friendship.canScoutForMe) { EmptyView() }
                            }
                        }
                    }
                    if !waitingOnThem.isEmpty {
                        group("Waiting for them") {
                            ForEach(waitingOnThem) { friendship in
                                row(friendship.friend, detail: "Hasn't confirmed yet") { EmptyView() }
                            }
                        }
                    }
                    if loaded && friends.isEmpty && problem == nil {
                        OAEmptyState(title: "No friends yet.", message: "OneAway only asks people your friends know. Invite one to get started.")
                    }
                    if !loaded { HStack { Spacer(); OAWaiting(size: 44); Spacer() } }
                }
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .refreshable { await load() }
        }
        .padding(.horizontal, OA.gutter)
        .background(OABackdrop(glow: false))
        .toolbar(.hidden, for: .navigationBar)
        .task { await load() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await load() } }  // someone may have accepted meanwhile
        }
    }

    /// A muted label and plain rows divided by hairlines.
    private func group<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.oaSM).foregroundStyle(OA.muted).padding(.bottom, 6)
            OARule()
            content()
        }
    }

    private func row<Trailing: View>(_ person: Person, detail: String, lit: Bool = false, @ViewBuilder trailing: () -> Trailing) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                OAFace(name: person.displayName, photo: person.photoUrl, size: 44, lit: lit)
                VStack(alignment: .leading, spacing: 2) {
                    Text(person.displayName.isEmpty ? "Someone" : person.displayName)
                        .font(.oaDisplay(19, relativeTo: .headline))
                        .foregroundStyle(OA.foreground)
                    Text(detail).font(.oaXS).foregroundStyle(OA.quiet)
                }
                Spacer(minLength: 8)
                trailing()
            }
            .padding(.vertical, 12)
            .accessibilityElement(children: .contain)
            OARule()
        }
    }

    private func load() async {
        do {
            friends = try await session.api.friends()
            if invite == nil { invite = try await session.api.createFriendInvite() }
            problem = nil
        } catch {
            session.note(error)
            problem = (error as? APIError)?.message ?? "Couldn't load your friends."
        }
        loaded = true
    }

    private func confirm(_ friendship: Friendship) async {
        await change(friendship) { _ = try await session.api.confirmFriend(friendship.id) }
    }

    private func ignore(_ friendship: Friendship) async {
        await change(friendship) { try await session.api.removeFriend(friendship.id) }
    }

    private func change(_ friendship: Friendship, _ work: () async throws -> Void) async {
        busy.insert(friendship.id)
        defer { busy.remove(friendship.id) }
        do {
            try await work()
            await load()
        } catch {
            session.note(error)
            problem = (error as? APIError)?.message ?? "That didn't work. Try again."
        }
    }
}
