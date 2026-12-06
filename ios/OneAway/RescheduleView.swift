import OneAwayKit
import SwiftUI

/// Move the quest: a new time, place or call link, any time before check-in. If the Helper already
/// said yes, they're asked again for the new time, and only the latest time counts.
struct RescheduleView: View {
    let model: QuestModel
    @Environment(\.dismiss) private var dismiss

    @State private var start: Date
    @State private var end: Date
    @State private var place: String
    @State private var callLink: String

    init(model: QuestModel) {
        self.model = model
        let quest = model.quest
        _start = State(initialValue: quest.windowStart ?? Date().addingTimeInterval(3600))
        _end = State(initialValue: quest.windowEnd ?? (quest.windowStart ?? Date()).addingTimeInterval(7200))
        _place = State(initialValue: quest.location)
        _callLink = State(initialValue: quest.callLink)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Spacer()
                Button("Close") { dismiss() }.buttonStyle(.oaLink).frame(minHeight: 44)
            }
            Text("Move it.").oaHeadline(37, lineHeight: 1.02, tracking: -0.024).foregroundStyle(OA.foreground).padding(.top, 8)
            VStack(spacing: 0) {
                OARule()
                row("From") { DatePicker("From", selection: $start, in: Date()...).labelsHidden() }
                row("Until") { DatePicker("Until", selection: $end, in: start...).labelsHidden() }
                if model.quest.mode == .remote {
                    row("Call link") {
                        TextField("https://", text: $callLink)
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .multilineTextAlignment(.trailing)
                    }
                } else {
                    row("Place") { TextField("Place", text: $place).multilineTextAlignment(.trailing) }
                }
            }
            .padding(.top, 28)
            if let problem = model.problem {
                Text(problem).font(.oaSM).foregroundStyle(OA.warn).padding(.top, 16)
            } else if model.status == .accepted {
                Text("\(model.quest.meetup?.helper.displayName ?? "The Helper") will be asked to accept the new time.")
                    .font(.oaXS).foregroundStyle(OA.quiet).padding(.top, 16)
            }
            Spacer()
            Button("Save") {
                Task {
                    let remote = model.quest.mode == .remote
                    let changes = Reschedule(
                        windowStart: start, windowEnd: end,
                        location: remote ? nil : place, callLink: remote ? callLink : nil
                    )
                    if await model.reschedule(changes) { dismiss() }
                }
            }
            .buttonStyle(.oa(.primary, arrow: false))
            .disabled(model.working)
        }
        .padding(.horizontal, OA.gutter)
        .padding(.bottom, 12)
        .background(OABackdrop(glow: false))
        .presentationBackground(OA.background)
        .oaChrome()
    }

    private func row<Value: View>(_ label: String, @ViewBuilder value: () -> Value) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text(label).font(.oaSM).foregroundStyle(OA.muted)
                Spacer(minLength: 12)
                value().font(.oaSM).foregroundStyle(OA.foreground)
            }
            .frame(minHeight: 56)
            OARule()
        }
    }
}
