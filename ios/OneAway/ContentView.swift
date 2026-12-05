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
            case .signedOut:
                SignInView()
            case .signedIn(let me):
                HomeView(me: me)
            case .unreachable(let message):
                ContentUnavailableView {
                    Label("Can't reach OneAway", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Try again") { Task { await session.start() } }
                        .buttonStyle(.borderedProminent)
                    Button("Sign out") { Task { await session.signOut() } }
                }
            }
        }
        .task { await session.start() }
        .onOpenURL { session.open($0) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await session.foregrounded() } }
        }
    }
}
