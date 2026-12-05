import OneAwayKit
import SwiftUI

/// The last screen: what actually happened. The real path, the vouch, the evidence, the outcome and
/// the split, straight from the server's record. Stand-in steps are badged and money is always labeled.
struct ReceiptView: View {
    let questID: UUID
    @Environment(SessionStore.self) private var session

    @State private var receipt: Receipt?
    @State private var problem: String?

    var body: some View {
        List {
            if let receipt {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        StatusPill(status: receipt.outcome.status)
                        Text(receipt.ask).font(.headline)
                        Text(receipt.summary.text).font(.subheadline).foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 4)
                }

                Section("Path") {
                    PathRow(role: "Requester", name: receipt.path.requester.displayName, step: nil)
                    if let scout = receipt.path.scout {
                        PathRow(role: "Scout", name: scout.displayName, step: scout)
                    }
                    if let helper = receipt.path.helper {
                        PathRow(role: "Helper", name: helper.displayName, step: helper)
                    }
                    if let note = receipt.path.note {
                        Text(note).font(.footnote).foregroundStyle(.secondary)
                    }
                }

                if let vouch = receipt.vouch {
                    Section("Vouch") {
                        HStack(alignment: .top) {
                            Text("“\(vouch.text)”")
                            if vouch.byStandIn { StandInBadge() }
                        }
                    }
                }

                Section("What happened") {
                    if let at = receipt.evidence.checkedInAt {
                        LabeledContent("Checked in" + (receipt.evidence.checkinMethod.map { " (\($0))" } ?? ""), value: at, format: .dateTime.hour().minute())
                    }
                    if let at = receipt.evidence.requesterConfirmedAt {
                        LabeledContent("You confirmed", value: at, format: .dateTime.hour().minute())
                    }
                    if let at = receipt.evidence.helperConfirmedAt {
                        LabeledContent("Helper confirmed", value: at, format: .dateTime.hour().minute())
                    }
                    if let note = receipt.evidence.requesterNote { Text("You: \(note)").font(.footnote) }
                    if let note = receipt.evidence.helperNote { Text("Helper: \(note)").font(.footnote) }
                    if let seconds = receipt.outcome.secondsToEnd {
                        LabeledContent(receipt.outcome.label, value: "\(max(seconds / 60, 1)) min after the ask")
                    } else {
                        Text(receipt.outcome.label)
                    }
                }

                Section("Reward") {
                    if receipt.reward.type == .cash {
                        Text(receipt.reward.label).font(.headline)
                        ForEach(receipt.reward.shares, id: \.role) { share in
                            Text(share.label).font(.subheadline)
                        }
                    }
                    Text(receipt.reward.message).font(.footnote).foregroundStyle(.secondary)
                }
            } else if let problem {
                ContentUnavailableView {
                    Label("Couldn't load the receipt", systemImage: "doc.text")
                } description: {
                    Text(problem)
                } actions: {
                    Button("Try again") { Task { await load() } }
                }
            }
        }
        .overlay { if receipt == nil && problem == nil { ProgressView() } }
        .navigationTitle("Receipt")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        do {
            receipt = try await session.api.receipt(questID)
            problem = nil
        } catch {
            session.note(error)
            problem = (error as? APIError)?.message ?? "Try again."
        }
    }
}

private struct PathRow: View {
    let role: String
    let name: String
    let step: Receipt.Step?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text(role).font(.caption).foregroundStyle(.secondary).frame(width: 74, alignment: .leading)
                Text(name).font(.body.weight(.medium))
                if step?.byStandIn == true { StandInBadge() }
            }
            if let detail {
                Text(detail).font(.footnote).foregroundStyle(.secondary).padding(.leading, 80)
            }
        }
    }

    private var detail: String? {
        guard let step else { return nil }
        var parts: [String] = []
        let work = [step.title, step.company].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        if !work.isEmpty { parts.append(work) }
        if let label = step.choiceLabel { parts.append(label) }
        if step.accepted == false { parts.append("Asked, hasn't answered yet") }
        if step.byStandIn { parts.append("An AI stand-in answered for them") }
        if step.standInAnsweredFirst { parts.append("An AI stand-in answered first; then they answered themselves") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}
