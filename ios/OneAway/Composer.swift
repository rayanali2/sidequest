import OneAwayKit
import Observation
import SwiftUI

/// Everything the one-line composer sends. Defaults make the quest on their own (a free ask, no set time), exactly
/// as the old form did; reward, place and time are optional and live in the details sheet.
@MainActor
@Observable
final class ComposerModel {
    var draft = QuestDraft(ask: "")
    var amount = ""
    var hasWindow = false
    var windowStart = Date().addingTimeInterval(3600)
    var windowEnd = Date().addingTimeInterval(2 * 3600)
    private(set) var serverSplit: Split?
    private(set) var working = false
    var problem: String?
    private(set) var fieldProblems: [String: [String]] = [:]

    var cents: Int? { Money.cents(fromTyped: amount) }
    var previewKey: String { "\(draft.rewardType.rawValue)-\(cents ?? 0)-\(draft.currency)" }

    var split: Split? {
        guard draft.rewardType == .cash, let cents, cents > 0 else { return nil }
        // The server's numbers win; the local ones show while it answers.
        if let serverSplit, serverSplit.totalCents == cents, serverSplit.currency == draft.currency { return serverSplit }
        return Split.preview(totalCents: cents, currency: draft.currency)
    }

    var canSend: Bool {
        guard !draft.ask.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        switch draft.rewardType {
        case .cash: return (cents ?? 0) > 0
        case .perk: return !draft.perk.trimmingCharacters(in: .whitespaces).isEmpty
        default: return true
        }
    }

    /// "Add a reward or a time", or what was added.
    var detailsSummary: String {
        var parts: [String] = []
        switch draft.rewardType {
        case .cash: if let split { parts.append(split.total.text) }
        case .perk: if !draft.perk.isEmpty { parts.append(draft.perk) }
        default: break
        }
        if hasWindow { parts.append(windowStart.formatted(.dateTime.weekday(.abbreviated).hour().minute())) }
        return parts.isEmpty ? "Add a reward or a time" : parts.joined(separator: " · ")
    }

    func problems(for field: String) -> String? { fieldProblems[field]?.joined(separator: " ") }

    func startOver(ask: String = "") {
        draft = QuestDraft(ask: ask)
        amount = ""
        hasWindow = false
        serverSplit = nil
        problem = nil
        fieldProblems = [:]
    }

    func refreshSplit(_ api: APIClient) async {
        guard draft.rewardType == .cash, let cents, cents > 0 else { return }
        try? await Task.sleep(for: .milliseconds(300))  // wait for typing to pause
        guard !Task.isCancelled else { return }
        serverSplit = try? await api.splitPreview(rewardCents: cents, currency: draft.currency)
    }

    /// Create, then start the run. The same draft key means a double tap or a retry never makes a second quest. If
    /// the quest exists but the run couldn't start, the quest screen offers to start it.
    func send(_ session: SessionStore) async -> (Quest, APIError?)? {
        guard !working else { return nil }
        working = true
        problem = nil
        fieldProblems = [:]
        defer { working = false }
        var sending = draft
        sending.ask = draft.ask.trimmingCharacters(in: .whitespacesAndNewlines)
        sending.rewardCents = draft.rewardType == .cash ? (cents ?? 0) : 0
        if draft.rewardType != .perk { sending.perk = "" }
        sending.windowStart = hasWindow ? windowStart : nil
        sending.windowEnd = hasWindow ? windowEnd : nil
        if sending.mode == .remote { sending.location = "" } else { sending.callLink = "" }
        do {
            let quest = try await session.api.createQuest(sending)
            let result: (Quest, APIError?)
            do {
                result = (try await session.api.run(quest.id), nil)
            } catch let error as APIError {
                result = (quest, error)
            }
            startOver()
            return result
        } catch let error as APIError {
            session.note(error)
            // A rejected ask keeps the text, with QuestMaster's reason, so it can be edited and retried.
            problem = error.code == .validationError && !error.fields.isEmpty ? nil : error.message
            fieldProblems = error.fields
        } catch {
            problem = "Something went wrong. Try again."
        }
        return nil
    }
}

/// The web's composer (web/components/composer.tsx): one serif line you type on, a rule that fills with the accent
/// when you are in it, and an arrow that appears once there is something to send.
struct ComposerLine: View {
    @Bindable var model: ComposerModel
    var focused: FocusState<Bool>.Binding
    let send: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .bottom, spacing: 12) {
                TextField(
                    "", text: $model.draft.ask,
                    prompt: Text("What do you need?").foregroundColor(OA.foreground.opacity(0.46)),
                    axis: .vertical
                )
                .lineLimit(1...6)
                .focused(focused)
                .font(.oaDisplay(43, relativeTo: .largeTitle))
                .tracking(-0.024 * 43)
                .foregroundStyle(OA.foreground)
                .tint(OA.accent)
                .submitLabel(.send)
                .onSubmit { if model.canSend { send() } }
                .accessibilityIdentifier("composer")

                if model.working {
                    OAWaiting(size: 52)
                } else if model.canSend {
                    Button(action: send) {
                        OAArrow().stroke(OA.onAccent, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                            .frame(width: 18, height: 18)
                            .frame(width: OA.controlHeight, height: OA.controlHeight)
                            .background(OA.accent, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Find my person")
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
                }
            }
            .animation(reduceMotion ? nil : OA.ease(OA.Dur.state), value: model.canSend)
            .padding(.bottom, 10)

            ZStack(alignment: .leading) {
                Rectangle().fill(OA.controlEdge).frame(height: 1)
                Rectangle().fill(OA.accent).frame(height: 1)
                    .scaleEffect(x: focused.wrappedValue ? 1 : 0, anchor: .leading)
                    .animation(reduceMotion ? nil : OA.ease(OA.Dur.draw), value: focused.wrappedValue)
            }
        }
    }
}

/// A check mark, drawn.
struct OACheck: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX + rect.width * 0.08, y: rect.midY + rect.height * 0.05))
        path.addLine(to: CGPoint(x: rect.minX + rect.width * 0.38, y: rect.maxY - rect.height * 0.15))
        path.addLine(to: CGPoint(x: rect.maxX - rect.width * 0.05, y: rect.minY + rect.height * 0.2))
        return path
    }
}

/// A right-pointing arrow, drawn.
struct OAArrow: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        path.move(to: CGPoint(x: rect.midX + rect.width * 0.1, y: rect.minY + rect.height * 0.12))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.midX + rect.width * 0.1, y: rect.maxY - rect.height * 0.12))
        return path
    }
}

/// Reward, place and time: a short sheet in the Helper page's detail-list style (label left, value right,
/// hairlines). Everything here is optional.
struct DetailsSheet: View {
    @Bindable var model: ComposerModel
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("Add a reward or a time.").oaHeadline(37, lineHeight: 1.02, tracking: -0.024).foregroundStyle(OA.foreground)

                HStack(spacing: 8) {
                    pill("Cash", .cash)
                    pill("Free", .free)
                    pill("A thank-you", .perk)
                }

                VStack(spacing: 0) {
                    OARule()
                    switch model.draft.rewardType {
                    case .cash:
                        row("Amount") {
                            HStack(spacing: 2) {
                                Text("$")
                                TextField("20", text: $model.amount).keyboardType(.decimalPad).multilineTextAlignment(.trailing).frame(maxWidth: 110)
                                Menu(model.draft.currency) {
                                    Button("CAD") { model.draft.currency = "CAD" }
                                    Button("USD") { model.draft.currency = "USD" }
                                }
                                .foregroundStyle(OA.muted)
                            }
                        }
                    case .perk:
                        row("What") {
                            TextField("coffee on me", text: $model.draft.perk).multilineTextAlignment(.trailing)
                        }
                    default:
                        EmptyView()
                    }
                    row("Where") {
                        HStack(spacing: 8) {
                            Button("In person") { model.draft.mode = .inPerson }.buttonStyle(OAPillStyle(selected: model.draft.mode == .inPerson))
                            Button("On a call") { model.draft.mode = .remote }.buttonStyle(OAPillStyle(selected: model.draft.mode == .remote))
                        }
                    }
                    if model.draft.mode == .remote {
                        row("Call link") {
                            TextField("https://", text: $model.draft.callLink)
                                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .multilineTextAlignment(.trailing)
                        }
                    } else {
                        row("Place") { TextField("Anywhere", text: $model.draft.location).multilineTextAlignment(.trailing) }
                    }
                    row("Time") {
                        Button(model.hasWindow ? "Set" : "Any time") { model.hasWindow.toggle() }
                            .buttonStyle(OAPillStyle(selected: model.hasWindow))
                    }
                    if model.hasWindow {
                        row("From") { DatePicker("From", selection: $model.windowStart).labelsHidden() }
                        row("Until") { DatePicker("Until", selection: $model.windowEnd, in: model.windowStart...).labelsHidden() }
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    if let split = model.split {
                        Text("\(split.total.text) → \(split.helper.text) Helper / \(split.scout.text) Scout")
                            .font(.oaUI(15, .medium, relativeTo: .subheadline)).foregroundStyle(OA.foreground)
                        Text(session.config.testModeLabels
                            ? "Stripe test mode. Not real money. Released only when you both confirm it happened."
                            : "Released only when you both confirm it happened.")
                            .font(.oaXS).foregroundStyle(OA.quiet)
                    }
                    ForEach(["reward_cents", "perk", "call_link", "window_end"], id: \.self) { field in
                        if let message = model.problems(for: field) { Text(message).font(.oaXS).foregroundStyle(OA.warn) }
                    }
                }

                Button("Done") { dismiss() }.buttonStyle(.oa(.primary, arrow: false))
            }
            .padding(.horizontal, OA.gutter)
            .padding(.vertical, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(OABackdrop(glow: false))
        .presentationDetents([.large])
        .presentationBackground(OA.background)
        .task(id: model.previewKey) { await model.refreshSplit(session.api) }
        .oaChrome()
    }

    private func pill(_ title: String, _ kind: RewardType) -> some View {
        Button(title) { model.draft.rewardType = kind }.buttonStyle(OAPillStyle(selected: model.draft.rewardType == kind))
    }

    private func row<Value: View>(_ label: String, @ViewBuilder value: () -> Value) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 12) {
                Text(label).font(.oaSM).foregroundStyle(OA.muted)
                Spacer(minLength: 12)
                value().font(.oaSM).foregroundStyle(OA.foreground)
            }
            .frame(minHeight: 56)
            OARule()
        }
    }
}
