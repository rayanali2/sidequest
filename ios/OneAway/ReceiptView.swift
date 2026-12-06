import OneAwayKit
import SwiftUI

/// The last screen, the web's receipt: the lit route, "One hop away.", the ask, a hairline list of who got what,
/// the vouch, how long it took, and one button. The full log lives behind "More" on the quest.
struct ReceiptView: View {
    let questID: UUID
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.oaAskAgain) private var askAgain

    @State private var receipt: Receipt?
    @State private var problem: String?

    private var me: Me? {
        if case .signedIn(let me) = session.state { return me }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            OATopBar(onBack: { dismiss() })
            if let receipt {
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        OARoute(people: route(receipt))
                            .padding(.top, 24)
                        VStack(alignment: .leading, spacing: 12) {
                            Text(receipt.outcome.status == .completed ? "One hop away." : receipt.outcome.label + ".")
                                .oaHeadline(43, lineHeight: 1.02, tracking: -0.024)
                                .foregroundStyle(receipt.outcome.status == .completed ? OA.accent : OA.foreground)
                                .accessibilityIdentifier("receipt-headline")
                                .accessibilityAddTraits(.isHeader)
                            Text(receipt.ask).font(.oaLG).foregroundStyle(OA.muted)
                        }
                        list(receipt)
                        if let vouch = receipt.vouch {
                            HStack(alignment: .top, spacing: 14) {
                                Rectangle().fill(OA.controlEdge).frame(width: 1)
                                HStack(alignment: .firstTextBaseline, spacing: 8) {
                                    Text("“\(vouch.text)”").oaQuoteLine(20).foregroundStyle(OA.foreground)
                                    if vouch.byStandIn { StandInMark() }
                                }
                            }
                            .fixedSize(horizontal: false, vertical: true)
                        }
                        if let took = took(receipt) {
                            Text(took).font(.oaXS).foregroundStyle(OA.quiet)
                        }
                    }
                    .padding(.bottom, 24)
                }
                .scrollIndicators(.hidden)
                Button("Ask again") { askAgain(receipt.ask) }.buttonStyle(.oaSecondary).padding(.bottom, 12)
            } else if let problem {
                Spacer()
                OAEmptyState(title: "Couldn't load it.", message: problem) {
                    Button("Try again") { Task { await load() } }.buttonStyle(.oaPrimary)
                }
                Spacer()
            } else {
                Spacer()
                HStack { Spacer(); OAWaiting(); Spacer() }
                Spacer()
            }
        }
        .padding(.horizontal, OA.gutter)
        .background(OABackdrop(glow: false))
        .toolbar(.hidden, for: .navigationBar)
        .task { await load() }
    }

    private func route(_ receipt: Receipt) -> [RoutePerson] {
        let path = receipt.path
        let scoutShare = receipt.reward.shares.first { $0.role == "SCOUT" }
        let helperShare = receipt.reward.shares.first { $0.role == "HELPER" }
        return [
            RoutePerson(id: "you", name: path.requester.displayName, photo: me?.photoUrl, reached: true),
            RoutePerson(
                id: "scout", name: path.scout?.displayName ?? "", photo: nil, known: path.scout != nil,
                reached: path.scout != nil, amount: scoutShare.map(amountText)
            ),
            RoutePerson(
                id: "helper", name: path.helper?.displayName ?? "", photo: nil, known: path.helper != nil,
                reached: path.helper != nil && path.helper?.accepted != false, amount: helperShare.map(amountText)
            ),
        ]
    }

    /// "$16.00": the currency is said once, on the total.
    private func amountText(_ share: Share) -> String {
        Money(cents: share.amountCents, currency: share.currency).text.replacingOccurrences(of: " \(share.currency)", with: "")
    }

    /// Name in the serif, role beside it, amount on the right; the total at the foot.
    private func list(_ receipt: Receipt) -> some View {
        let path = receipt.path
        return VStack(spacing: 0) {
            OARule()
            if let helper = path.helper {
                line(helper, role: "Helper", share: receipt.reward.shares.first { $0.role == "HELPER" })
            }
            if let scout = path.scout {
                line(scout, role: "Scout", share: receipt.reward.shares.first { $0.role == "SCOUT" })
            }
            if receipt.reward.type == .cash {
                HStack(alignment: .firstTextBaseline) {
                    Text("Total reward").font(.oaUI(17, .semibold))
                    Spacer()
                    Text(Money(cents: receipt.reward.totalCents, currency: receipt.reward.currency).text)
                        .font(.oaDisplay(24, relativeTo: .title2)).monospacedDigit().foregroundStyle(OA.accent)
                }
                .foregroundStyle(OA.foreground)
                .padding(.vertical, 18)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("receipt-total")
                OARule()
            } else if !receipt.reward.label.isEmpty {
                Text(receipt.reward.label).font(.oaLG).foregroundStyle(OA.muted).padding(.vertical, 16)
                OARule()
            }
        }
    }

    private func line(_ step: Receipt.Step, role: String, share: Share?) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(step.displayName).font(.oaDisplay(19, relativeTo: .headline)).foregroundStyle(OA.foreground)
                Text(role).font(.oaSM).foregroundStyle(OA.muted)
                if step.byStandIn { StandInMark() }
                Spacer()
                if let share {
                    Text(amountText(share))
                        .font(.oaFigures(19, .medium, relativeTo: .title3))
                        .foregroundStyle(OA.foreground)
                }
            }
            .padding(.vertical, 18)
            .accessibilityElement(children: .combine)
            OARule()
        }
    }

    private func took(_ receipt: Receipt) -> String? {
        guard let seconds = receipt.outcome.secondsToEnd else { return nil }
        return seconds < 90 ? "It took \(max(seconds, 1)) seconds." : "It took \(Int((Double(seconds) / 60).rounded())) minutes."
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

private struct AskAgainKey: EnvironmentKey {
    static let defaultValue: (String) -> Void = { _ in }
}

extension EnvironmentValues {
    /// Back to the composer with the ask already typed (set by Home).
    var oaAskAgain: (String) -> Void {
        get { self[AskAgainKey.self] }
        set { self[AskAgainKey.self] = newValue }
    }
}
