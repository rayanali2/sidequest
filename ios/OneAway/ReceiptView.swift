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
                    VStack(alignment: .leading, spacing: 12) {
                        StatusPill(status: receipt.outcome.status)
                        Text(receipt.ask).oaDisplay(28, relativeTo: .title).foregroundStyle(OA.foreground)
                        Text(receipt.summary.text).font(.oaBase).foregroundStyle(OA.muted)
                    }
                    .oaBareRow(EdgeInsets(top: 4, leading: 2, bottom: 8, trailing: 0))  // 2: room for the pill's edge
                }

                Section {
                    PathRow(role: "Requester", name: receipt.path.requester.displayName, step: nil)
                    if let scout = receipt.path.scout {
                        PathRow(role: "Scout", name: scout.displayName, step: scout)
                    }
                    if let helper = receipt.path.helper {
                        PathRow(role: "Helper", name: helper.displayName, step: helper)
                    }
                    if let note = receipt.path.note {
                        Text(note).font(.oaXS).foregroundStyle(OA.quiet)
                    }
                } header: {
                    OAHeader("Path")
                }
                .oaRow()

                if let vouch = receipt.vouch {
                    Section {
                        HStack(alignment: .top) {
                            Text("“\(vouch.text)”").font(.oaQuote(22)).foregroundStyle(OA.foreground)
                            if vouch.byStandIn { StandInBadge() }
                        }
                        .padding(.vertical, 4)
                    } header: {
                        OAHeader("Vouch")
                    }
                    .oaRow()
                }

                Section {
                    if let at = receipt.evidence.checkedInAt {
                        LabeledContent("Checked in" + (receipt.evidence.checkinMethod.map { " (\($0))" } ?? ""), value: at, format: .dateTime.hour().minute())
                    }
                    if let at = receipt.evidence.requesterConfirmedAt {
                        LabeledContent("You confirmed", value: at, format: .dateTime.hour().minute())
                    }
                    if let at = receipt.evidence.helperConfirmedAt {
                        LabeledContent("Helper confirmed", value: at, format: .dateTime.hour().minute())
                    }
                    if let note = receipt.evidence.requesterNote { Text("You: \(note)").font(.oaSM).foregroundStyle(OA.muted) }
                    if let note = receipt.evidence.helperNote { Text("Helper: \(note)").font(.oaSM).foregroundStyle(OA.muted) }
                    if let seconds = receipt.outcome.secondsToEnd {
                        LabeledContent(receipt.outcome.label, value: "\(max(seconds / 60, 1)) min after the ask")
                    } else {
                        Text(receipt.outcome.label).font(.oaSM)
                    }
                } header: {
                    OAHeader("What happened")
                }
                .oaRow()

                Section {
                    if receipt.reward.type == .cash {
                        Text(receipt.reward.label).font(.oaUI(17, .semibold)).foregroundStyle(OA.accent)
                        ForEach(receipt.reward.shares, id: \.role) { share in
                            Text(share.label).font(.oaSM).foregroundStyle(OA.foreground)
                        }
                    }
                    Text(receipt.reward.message).font(.oaXS).foregroundStyle(OA.quiet)
                } header: {
                    OAHeader("Reward")
                }
                .oaRow()
            } else if let problem {
                OAEmptyState(title: "Couldn't load the receipt", message: problem) {
                    Button("Try again") { Task { await load() } }.buttonStyle(.oaPrimary)
                }
                .oaBareRow(EdgeInsets(top: 16, leading: 0, bottom: 8, trailing: 0))
            }
        }
        .oaList()
        .overlay { if receipt == nil && problem == nil { ProgressView().tint(OA.muted) } }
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
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(role).font(.oaXS).foregroundStyle(OA.quiet).frame(width: 74, alignment: .leading)
                Text(name).oaDisplay(19, relativeTo: .headline).foregroundStyle(OA.foreground)
                if step?.byStandIn == true { StandInBadge() }
            }
            if let detail {
                Text(detail).font(.oaXS).foregroundStyle(OA.muted).padding(.leading, 80)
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
