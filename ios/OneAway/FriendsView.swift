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
                if let invite {
                    ShareLink(item: invite.url, message: Text("Be my friend on OneAway, so we can help each other reach the right people.")) {
                        Label("Invite a friend", systemImage: "person.badge.plus")
                    }
                } else {
                    Label("Invite a friend", systemImage: "person.badge.plus").foregroundStyle(.secondary)
                }
            } footer: {
                Text("They open your link, say you're friends and sign in. Then you confirm them here.")
            }

            if let problem {
                Section { Text(problem).foregroundStyle(.red) }
            }

            if !waitingOnMe.isEmpty {
                Section("Waiting for you") {
                    ForEach(waitingOnMe) { friendship in
                        HStack {
                            PersonLabel(person: friendship.friend, detail: "Says you're friends")
                            Spacer()
                            Button("Ignore") { Task { await ignore(friendship) } }
                                .buttonStyle(.bordered)
                            Button("Confirm") { Task { await confirm(friendship) } }
                                .buttonStyle(.borderedProminent)
                        }
                        .disabled(busy.contains(friendship.id))
                    }
                }
            }

            if !confirmed.isEmpty {
                Section("Friends") {
                    ForEach(confirmed) { friendship in
                        PersonLabel(
                            person: friendship.friend,
                            detail: friendship.canScoutForMe ? "Ready as a Scout" : "Hasn't set up as a Scout yet",
                            ready: friendship.canScoutForMe
                        )
                    }
                }
            }

            if !waitingOnThem.isEmpty {
                Section("Waiting for them") {
                    ForEach(waitingOnThem) { friendship in
                        PersonLabel(person: friendship.friend, detail: "Hasn't confirmed yet")
                    }
                }
            }

            if loaded && friends.isEmpty && problem == nil {
                ContentUnavailableView(
                    "No friends yet", systemImage: "person.2",
                    description: Text("OneAway only asks people your friends know. Invite one to get started.")
                )
            }
        }
        .overlay { if !loaded { ProgressView() } }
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
            AsyncImage(url: person.photoUrl.flatMap(URL.init(string:))) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Image(systemName: "person.crop.circle.fill").resizable().foregroundStyle(.quaternary)
            }
            .frame(width: 36, height: 36)
            .clipShape(Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(person.displayName.isEmpty ? "Someone" : person.displayName)
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(ready == true ? Color.green : Color.secondary)
            }
        }
    }
}
