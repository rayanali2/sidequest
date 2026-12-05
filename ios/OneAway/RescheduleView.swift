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
        NavigationStack {
            Form {
                Section("When") {
                    DatePicker("From", selection: $start, in: Date()...)
                    DatePicker("Until", selection: $end, in: start...)
                }
                Section(model.quest.mode == .remote ? "Call link" : "Where") {
                    if model.quest.mode == .remote {
                        TextField("https://…", text: $callLink).keyboardType(.URL).textInputAutocapitalization(.never)
                    } else {
                        TextField("Place", text: $place)
                    }
                }
                if let problem = model.problem {
                    Section { Text(problem).foregroundStyle(.red) }
                }
                if model.status == .accepted {
                    Section {
                        Text("\(model.quest.meetup?.helper.displayName ?? "The Helper") already said yes, so they'll be asked to accept the new time.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("Reschedule")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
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
                    .disabled(model.working)
                }
            }
        }
    }
}
