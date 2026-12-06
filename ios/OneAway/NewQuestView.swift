import OneAwayKit
import SwiftUI

/// The screen that starts everything: one ask, one button. Details are optional and tucked away.
/// The split is shown before the button, always labeled as test-mode money.
struct NewQuestView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    /// Called with the created quest and, if the run couldn't start, why (the quest screen retries it).
    let onCreated: (Quest, APIError?) -> Void

    @State private var draft = QuestDraft(ask: "")
    @State private var amount = ""
    @State private var hasWindow = false
    @State private var windowStart = Date().addingTimeInterval(3600)
    @State private var windowEnd = Date().addingTimeInterval(2 * 3600)
    @State private var serverSplit: Split?
    @State private var working = false
    @State private var problem: String?
    @State private var fieldProblems: [String: [String]] = [:]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("What do you need? e.g. a 5-minute intro chat with a VC who backs consumer apps, at Stan HQ today", text: $draft.ask, axis: .vertical)
                        .lineLimit(4...10)
                        .font(.oaDisplay(24, relativeTo: .title2))
                        .foregroundStyle(OA.foreground)
                    problems(for: "ask")
                } header: {
                    Text("You’re closer \(Text("than you think.").foregroundStyle(OA.accent))")
                        .font(.oaSM)
                        .foregroundStyle(OA.muted)
                        .textCase(nil)
                }
                .oaRow()

                Section {
                    Picker("Reward", selection: $draft.rewardType) {
                        Text("Cash").tag(RewardType.cash)
                        Text("Free").tag(RewardType.free)
                        Text("A thank-you").tag(RewardType.perk)
                    }
                    .pickerStyle(.segmented)
                    switch draft.rewardType {
                    case .cash:
                        HStack {
                            Text("$")
                            TextField("20", text: $amount).keyboardType(.decimalPad)
                            Picker("Currency", selection: $draft.currency) {
                                Text("CAD").tag("CAD")
                                Text("USD").tag("USD")
                            }
                            .labelsHidden()
                        }
                        problems(for: "reward_cents")
                    case .perk:
                        TextField("e.g. coffee on me", text: $draft.perk)
                        problems(for: "perk")
                    default:
                        EmptyView()
                    }
                    SplitPreview(rewardType: draft.rewardType, split: split)
                } header: {
                    OAHeader("Reward")
                }
                .oaRow()

                Section {
                    DisclosureGroup("More details") {
                        TextField("How you'll know it worked", text: $draft.successCondition, axis: .vertical)
                        TextField("Who can help (qualifications)", text: $draft.criteria, axis: .vertical)
                        Picker("Where", selection: $draft.mode) {
                            Text("In person").tag(QuestMode.inPerson)
                            Text("On a call").tag(QuestMode.remote)
                        }
                        if draft.mode == .remote {
                            TextField("Call link (https)", text: $draft.callLink)
                                .keyboardType(.URL)
                                .textInputAutocapitalization(.never)
                            problems(for: "call_link")
                        } else {
                            TextField("Place", text: $draft.location)
                        }
                        Stepper("About \(draft.durationMinutes) minutes", value: $draft.durationMinutes, in: 5...10)
                        problems(for: "duration_minutes")
                        Toggle("Set a time", isOn: $hasWindow)
                        if hasWindow {
                            DatePicker("From", selection: $windowStart)
                            DatePicker("Until", selection: $windowEnd, in: windowStart...)
                            problems(for: "window_end")
                        }
                    }
                    .font(.oaBase)
                }
                .oaRow()

                if let problem {
                    Section { Text(problem).font(.oaSM).foregroundStyle(OA.warn) }.oaRow()
                }

                Section {
                    Button {
                        Task { await send() }
                    } label: {
                        HStack(spacing: 8) {
                            if working { ProgressView().tint(OA.onAccent) }
                            Text(working ? "Sending…" : "Find my person")
                        }
                    }
                    .buttonStyle(.oa(.primary, arrow: !working))
                    .disabled(working || !canSend)
                    .oaBareRow()
                } footer: {
                    Text("One tap. OneAway picks the friend most likely to know the right person; their vouch is the only approval.")
                        .font(.oaXS)
                        .foregroundStyle(OA.quiet)
                        .padding(.top, 4)
                }
            }
            .oaList()
            .navigationTitle("New quest")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.foregroundStyle(OA.muted).disabled(working)
                }
            }
            .task(id: previewKey) { await refreshSplit() }
            .interactiveDismissDisabled(working)
        }
        .oaChrome()
    }

    private var cents: Int? { Money.cents(fromTyped: amount) }
    private var previewKey: String { "\(draft.rewardType.rawValue)-\(cents ?? 0)-\(draft.currency)" }

    private var split: Split? {
        guard draft.rewardType == .cash, let cents, cents > 0 else { return nil }
        // The server's numbers win; the local ones show while it answers.
        if let serverSplit, serverSplit.totalCents == cents, serverSplit.currency == draft.currency { return serverSplit }
        return Split.preview(totalCents: cents, currency: draft.currency)
    }

    private var canSend: Bool {
        guard !draft.ask.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        switch draft.rewardType {
        case .cash: return (cents ?? 0) > 0
        case .perk: return !draft.perk.trimmingCharacters(in: .whitespaces).isEmpty
        default: return true
        }
    }

    @ViewBuilder
    private func problems(for field: String) -> some View {
        if let messages = fieldProblems[field] {
            Text(messages.joined(separator: " ")).font(.oaXS).foregroundStyle(OA.warn)
        }
    }

    private func refreshSplit() async {
        guard draft.rewardType == .cash, let cents, cents > 0 else { return }
        try? await Task.sleep(for: .milliseconds(300))  // wait for typing to pause
        guard !Task.isCancelled else { return }
        serverSplit = try? await session.api.splitPreview(rewardCents: cents, currency: draft.currency)
    }

    /// Create, then start the run. The same draft key means a double tap or a retry never makes a
    /// second quest. If the quest exists but the run couldn't start, the quest screen offers to start it.
    private func send() async {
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
            do {
                onCreated(try await session.api.run(quest.id), nil)
            } catch let error as APIError {
                onCreated(quest, error)
            }
            dismiss()
        } catch let error as APIError {
            session.note(error)
            // A rejected ask keeps the text, with QuestMaster's reason, so it can be edited and retried.
            problem = error.code == .validationError && !error.fields.isEmpty ? nil : error.message
            fieldProblems = error.fields
        } catch {
            problem = "Something went wrong. Try again."
        }
    }
}

/// The split before the button. Cash always says what kind of money it is; free shows no amounts.
struct SplitPreview: View {
    @Environment(SessionStore.self) private var session
    let rewardType: RewardType
    let split: Split?

    var body: some View {
        switch rewardType {
        case .cash:
            if let split {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(split.total.text) → \(split.helper.text) Helper / \(split.scout.text) Scout")
                        .font(.oaUI(15, .medium, relativeTo: .subheadline))
                        .foregroundStyle(OA.foreground)
                    Text(session.config.testModeLabels
                        ? "Stripe test mode. Not real money. Released only when you both confirm it happened."
                        : "Released only when you both confirm it happened.")
                        .font(.oaXS)
                        .foregroundStyle(OA.quiet)
                }
            } else {
                Text("Enter an amount to see the split.").font(.oaXS).foregroundStyle(OA.quiet)
            }
        case .perk:
            Text("No cash to split.").font(.oaXS).foregroundStyle(OA.quiet)
        default:
            Text("Free quest").font(.oaXS).foregroundStyle(OA.quiet)
        }
    }
}
