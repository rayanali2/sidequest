import SwiftUI

@main
struct OneAwayApp: App {
    @State private var session = SessionStore()

    init() {
        OAAppearance.apply()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environment(session)
                .oaChrome()
        }
    }
}
