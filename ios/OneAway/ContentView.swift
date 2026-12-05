import SwiftUI

/// Placeholder for the Requester app (SID-104 onward).
struct ContentView: View {
    var body: some View {
        VStack(spacing: 8) {
            Text("OneAway")
                .font(.largeTitle.bold())
            Text("You're closer than you think.")
                .foregroundStyle(.secondary)
        }
        .padding()
    }
}

#Preview {
    ContentView()
}
