import CoreImage.CIFilterBuiltins
import OneAwayKit
import SwiftUI

/// The Requester's check-in screen at the meetup: a QR the Helper scans, with a PIN under it as the
/// fallback. The code lasts about a minute and is replaced before it expires; the screen stays awake
/// and bright while it shows. Checking in shows the two people met; it doesn't prove the favor was done.
struct CheckinView: View {
    let model: QuestModel
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    @State private var code: CheckinCode?
    @State private var problem: String?
    @State private var restoreBrightness: CGFloat?

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                if let code {
                    Text(code.message).font(.headline).multilineTextAlignment(.center)
                    if let image = QRCode.image(for: code.url.absoluteString) {
                        Image(uiImage: image)
                            .interpolation(.none)  // sharp squares scan; smoothed ones don't
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: 280)
                            .padding(12)
                            .background(.white, in: RoundedRectangle(cornerRadius: 16))
                            .accessibilityLabel("Check-in QR code")
                    }
                    VStack(spacing: 4) {
                        Text("or enter this PIN").font(.footnote).foregroundStyle(.secondary)
                        Text(code.pin)
                            .font(.system(size: 52, weight: .bold, design: .monospaced))
                            .tracking(6)
                            .accessibilityIdentifier("checkin-pin")
                    }
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        let left = max(Int(code.expiresAt.timeIntervalSince(context.date).rounded(.up)), 0)
                        Text(left > 0 ? "New code in \(left) s" : "Getting a new code…")
                            .font(.footnote.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                } else if let problem {
                    ContentUnavailableView {
                        Label("No code to show", systemImage: "qrcode")
                    } description: {
                        Text(problem)
                    } actions: {
                        Button("Try again") { Task { await fetch() } }.buttonStyle(.borderedProminent)
                    }
                } else {
                    ProgressView()
                }
                Spacer()
                if code != nil {
                    Button("New code") { Task { await fetch() } }
                    Text("If the PIN was entered wrong too many times, a new code starts fresh.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
            }
            .padding(24)
            .navigationTitle("Check in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .task { await keepFresh() }
        .onAppear { stayAwake(true) }
        .onDisappear { stayAwake(false) }
        .onChange(of: scenePhase) { _, phase in stayAwake(phase == .active) }
        // The Helper checked in: straight back to the quest, where "It happened" is waiting.
        .onChange(of: model.status) { _, status in if status != .accepted { dismiss() } }
    }

    /// Fetch a code, then replace it a few seconds before it expires, for as long as the screen shows.
    private func keepFresh() async {
        while !Task.isCancelled {
            await fetch()
            let wait = code.map { max($0.expiresAt.timeIntervalSinceNow - 5, 3) } ?? 3
            try? await Task.sleep(for: .seconds(wait))
        }
    }

    private func fetch() async {
        do {
            code = try await session.api.checkinCode(model.quest.id)
            problem = nil
        } catch {
            session.note(error)
            // Offline: keep showing the last code while it still works, never a stale one.
            if let code, code.expiresAt > Date() { return }
            code = nil
            problem = (error as? APIError)?.message ?? "Couldn't get a check-in code."
        }
    }

    private func stayAwake(_ on: Bool) {
        UIApplication.shared.isIdleTimerDisabled = on
        guard let screen = (UIApplication.shared.connectedScenes.first as? UIWindowScene)?.screen else { return }
        if on {
            if restoreBrightness == nil { restoreBrightness = screen.brightness }
            screen.brightness = 1
        } else if let previous = restoreBrightness {
            screen.brightness = previous
            restoreBrightness = nil
        }
    }
}

enum QRCode {
    static func image(for text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
              let rendered = CIContext().createCGImage(output, from: output.extent)
        else { return nil }
        return UIImage(cgImage: rendered)
    }
}
