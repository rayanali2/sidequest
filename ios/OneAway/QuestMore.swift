import OneAwayKit
import SwiftUI

/// Everything that isn't the one action: change it, stop it, and what happened so far.
struct QuestMore: View {
    let model: QuestModel
    let reschedule: () -> Void
    let cancel: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Spacer()
                    Button("Close") { dismiss() }.buttonStyle(.oaLink)
                }
                if !model.status.isFinal {
                    if model.status != .checkedIn && model.status != .created {
                        row("Reschedule", action: reschedule)
                    }
                    row("Cancel quest", ink: OA.warn, action: cancel)
                }
                Text("What happened").font(.oaSM).foregroundStyle(OA.muted).padding(.top, 28).padding(.bottom, 8)
                OARule()
                if model.timeline.rows.isEmpty {
                    Text(model.status == .created ? "Nothing yet." : "Waiting for the first step.")
                        .font(.oaSM).foregroundStyle(OA.quiet).padding(.vertical, 14)
                }
                // Newest first: the step that just happened is always on screen, without scrolling.
                ForEach(model.timeline.rows.reversed()) { row in
                    TimelineRowView(row: row)
                    OARule()
                }
                if !model.finished, model.connection != .live {
                    Text(model.connection == .polling ? "Slow connection." : "Reconnecting.")
                        .font(.oaXS).foregroundStyle(OA.quiet).padding(.top, 12)
                }
            }
            .padding(.horizontal, OA.gutter)
            .padding(.vertical, 12)
        }
        .background(OABackdrop(glow: false))
        .presentationDetents([.medium, .large])
        .presentationBackground(OA.background)
        .oaChrome()
    }

    private func row(_ title: String, ink: Color = OA.foreground, action: @escaping () -> Void) -> some View {
        VStack(spacing: 0) {
            Button(action: action) {
                Text(title).font(.oaBase).foregroundStyle(ink)
                    .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            OARule()
        }
    }
}

/// One line of the log. Bullets are quiet; only the yes is accent.
struct TimelineRowView: View {
    let row: TimelineRow

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle().fill(row.isYes ? OA.accent : OA.controlEdge).frame(width: 7, height: 7).padding(.top, 8)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(row.title)
                        .font(row.weight == .minor ? .oaSM : .oaUI(15, .semibold, relativeTo: .subheadline))
                        .foregroundStyle(row.weight == .minor ? OA.muted : OA.foreground)
                    if row.byStandIn { StandInMark() }
                    Spacer()
                    Text(row.time, style: .time).font(.oaFigures(12, .regular, relativeTo: .caption)).foregroundStyle(OA.quiet)
                }
                if !row.detail.isEmpty {
                    Text(row.detail).font(.oaXS).foregroundStyle(OA.muted)
                }
            }
        }
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
    }
}

private extension TimelineRow {
    var isYes: Bool { title == "Helper accepted" }
}
