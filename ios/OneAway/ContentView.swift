import SwiftUI

/// Routes on who is signed in. A stored session opens straight to home.
struct ContentView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            switch session.state {
            case .loading:
                ProgressView()
                    .tint(OA.muted)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(OABackdrop())
            case .signedOut:
                SignInView()
            case .signedIn(let me):
                HomeView(me: me)
            case .unreachable(let message):
                VStack(alignment: .leading, spacing: 0) {
                    Wordmark()
                    Spacer()
                    OAEmptyState(title: "Can't reach OneAway", message: message) {
                        VStack(spacing: 12) {
                            Button("Try again") { Task { await session.start() } }
                                .buttonStyle(.oaPrimary)
                            Button("Sign out") { Task { await session.signOut() } }
                                .buttonStyle(.oa(.secondary, arrow: false))
                        }
                    }
                    Spacer()
                    Spacer()
                }
                .padding(.horizontal, OA.gutter)
                .padding(.top, 8)
                .background(OABackdrop())
            }
        }
        .task { await session.start() }
        .onOpenURL { session.open($0) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await session.foregrounded() } }
        }
    }
}
