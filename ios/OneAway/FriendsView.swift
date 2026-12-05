import OneAwayKit
import SwiftUI

/// The Requester's half of making friends: share the personal link, confirm the people who accepted
/// it, and see who is ready to be a Scout. A friendship exists only when both sides confirm, so a
/// forwarded link can't create one. Only status is shown here, never anyone's contacts.
struct FriendsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase

    @State private var friends: [Friendship] = []
    @State private var invite: FriendInvite?
    @State private var loaded = false
    @State private var problem: String?
    @State private var busy: Set<Int> = []

    private var waitingOnMe: [Friendship] { friends.filter { $0.status == .pending && $0.awaitingMyConfirmation } }
    private var waitingOnThem: [Friendship] { friends.filter { $0.status == .pending && !$0.awaitingMyConfirmation } }
    private var confirmed: [Friendship] { friends.filter { $0.status == .confirmed } }

    var body: some View {
        List {
            Section {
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
                .oaBareRow()
            } footer: {
                Text("They open your link, say you're friends and sign in. Then you confirm them here.")
                    .font(.oaXS).foregroundStyle(OA.quiet)
            }

            if let problem {
                Section { Text(problem).font(.oaSM).foregroundStyle(OA.warn) }.oaRow()
            }

            if !waitingOnMe.isEmpty {
                Section {
                    ForEach(waitingOnMe) { friendship in
                        HStack(spacing: 8) {
                            PersonLabel(person: friendship.friend, detail: "Says you're friends")
                            Spacer()
                            Button("Ignore") { Task { await ignore(friendship) } }
                                .buttonStyle(.oa(.secondary, arrow: false, fullWidth: false, compact: true))
                            Button("Confirm") { Task { await confirm(friendship) } }
                                .buttonStyle(.oa(.primary, arrow: false, fullWidth: false, compact: true))
                        }
                        .disabled(busy.contains(friendship.id))
                    }
                } header: {
                    OAHeader("Waiting for you")
                }
                .oaRow()
            }

            if !confirmed.isEmpty {
                Section {
                    ForEach(confirmed) { friendship in
                        PersonLabel(
                            person: friendship.friend,
                            detail: friendship.canScoutForMe ? "Ready as a Scout" : "Hasn't set up as a Scout yet",
                            ready: friendship.canScoutForMe
                        )
                    }
                } header: {
                    OAHeader("Friends")
                }
                .oaRow()
            }

            if !waitingOnThem.isEmpty {
                Section {
                    ForEach(waitingOnThem) { friendship in
                        PersonLabel(person: friendship.friend, detail: "Hasn't confirmed yet")
                    }
                } header: {
                    OAHeader("Waiting for them")
                }
                .oaRow()
            }

            if loaded && friends.isEmpty && problem == nil {
                OAEmptyState(title: "No friends yet", message: "OneAway only asks people your friends know. Invite one to get started.")
                    .oaBareRow(EdgeInsets(top: 16, leading: 0, bottom: 8, trailing: 0))
            }
        }
        .oaList()
        .overlay { if !loaded { ProgressView().tint(OA.muted) } }
        .navigationTitle("Friends")
        .refreshable { await load() }
        .task { await load() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await load() } }  // someone may have accepted meanwhile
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

private struct PersonLabel: View {
    let person: Person
    let detail: String
    var ready: Bool?

    var body: some View {
        HStack(spacing: 12) {
            OAFace(name: person.displayName, photo: person.photoUrl, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(person.displayName.isEmpty ? "Someone" : person.displayName)
                    .oaDisplay(19, relativeTo: .headline)
                    .foregroundStyle(OA.foreground)
                Text(detail)
                    .font(.oaXS)
                    .foregroundStyle(ready == true ? OA.accent : OA.quiet)
            }
        }
        .padding(.vertical, 2)
    }
}
