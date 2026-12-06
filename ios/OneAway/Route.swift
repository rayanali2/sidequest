import SwiftUI
import UIKit

/// One person on the route. Names come from the data, never from the screen.
struct RoutePerson: Identifiable, Equatable {
    var id: String
    /// Full name; the route shows the first.
    var name: String
    var photo: String?
    /// Nobody yet: an empty dashed ring.
    var known = true
    /// Reached: the accent ring is on and the line has drawn to them.
    var reached = false
    /// Money under the name, in the accent (paid).
    var amount: String?

    var firstName: String { name.split(separator: " ").first.map(String.init) ?? name }
}

/// Three faces in three equal columns, joined at mid-height by a 1.5 pt line: the rule underneath, the accent
/// on top, drawing left to right over 1.1 s as each next person is reached.
struct OARoute: View {
    let people: [RoutePerson]
    var faceSize: CGFloat = 74
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var progress: CGFloat {
        guard people.count > 1 else { return 0 }
        let reached = people.lastIndex(where: \.reached) ?? 0
        return CGFloat(reached) / CGFloat(people.count - 1)
    }

    var body: some View {
        let ring = faceSize * 1.12
        ZStack(alignment: .top) {
            GeometryReader { proxy in
                let column = proxy.size.width / CGFloat(max(people.count, 1))
                let from = column / 2 + ring / 2, to = proxy.size.width - column / 2 - ring / 2
                Path { path in
                    path.move(to: CGPoint(x: from, y: ring / 2))
                    path.addLine(to: CGPoint(x: to, y: ring / 2))
                }
                .stroke(OA.rule, lineWidth: 1.5)
                Path { path in
                    path.move(to: CGPoint(x: from, y: ring / 2))
                    path.addLine(to: CGPoint(x: to, y: ring / 2))
                }
                .trim(from: 0, to: progress)
                .stroke(OA.accent, lineWidth: 1.5)
                .animation(reduceMotion ? nil : OA.inOut(OA.Dur.draw), value: progress)
            }
            .frame(height: ring)

            HStack(alignment: .top, spacing: 0) {
                ForEach(people) { person in
                    VStack(spacing: 12) {
                        OAFace(name: person.name, photo: person.photo, size: faceSize, lit: person.reached, empty: !person.known)
                            .background(Circle().fill(OA.background).frame(width: ring, height: ring))
                        Text(person.known ? person.firstName : " ")
                            .font(.oaSM)
                            .foregroundStyle(person.reached ? OA.foreground : OA.muted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                        if let amount = person.amount {
                            Text(amount).font(.oaFigures(17, .semibold)).foregroundStyle(OA.accent)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityIdentifier("route")
        .accessibilityLabel(people.filter(\.known).map(\.firstName).joined(separator: ", "))
    }
}

/// The web's stand-in mark (web/components/stand-in.tsx): the word "AI", quiet, outlined, never the accent.
struct StandInMark: View {
    var body: some View {
        Text("AI")
            .font(.oaUI(11, .semibold, relativeTo: .caption2))
            .tracking(0.04 * 11)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .foregroundStyle(OA.muted)
            .overlay(Capsule().strokeBorder(OA.controlEdge, lineWidth: 1))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("AI stand-in")
    }
}

/// A hairline, the web's `--rule`.
struct OARule: View {
    var color: Color = OA.rule
    var body: some View { Rectangle().fill(color).frame(height: 1) }
}

/// A quiet outlined pill, for options (reward kind, where): selected is bone, never green.
struct OAPillStyle: ButtonStyle {
    var selected = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.oaUI(15, .medium, relativeTo: .subheadline))
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .foregroundStyle(selected ? OA.foreground : OA.muted)
            .background(selected ? OA.surfaceRaised : .clear, in: Capsule())
            .overlay(Capsule().strokeBorder(selected ? OA.foreground.opacity(0.6) : OA.controlEdge, lineWidth: 1))
            .contentShape(Capsule())
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(OA.ease(OA.Dur.press), value: configuration.isPressed)
    }
}

// MARK: - The yes

/// The green flood on yes: the screen fills with the accent for 0.8 s (in by 18%, held to 45%, out by 100%) and
/// one success haptic fires. With Reduce Motion it is a still colour that lifts. Bump `trigger` to play it.
struct YesFlood: ViewModifier {
    let trigger: Int
    @State private var level = 0.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .overlay {
                OA.accent.opacity(level).ignoresSafeArea().allowsHitTesting(false).accessibilityHidden(true)
            }
            .onChange(of: trigger) { _, _ in play() }
    }

    private func play() {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        if reduceMotion {
            level = 0.5
            withAnimation(.easeOut(duration: 0.8)) { level = 0 }
            return
        }
        withAnimation(.easeIn(duration: 0.8 * 0.18)) { level = 1 }
        Task {
            try? await Task.sleep(for: .seconds(0.8 * 0.45))
            withAnimation(.easeOut(duration: 0.8 * 0.55)) { level = 0 }
        }
    }
}

extension View {
    func oaYesFlood(_ trigger: Int) -> some View { modifier(YesFlood(trigger: trigger)) }

    /// Arrival: opacity 0 to 1 with a 12 pt rise over 0.64 s, siblings staggered by 60 ms.
    func oaArrive(_ index: Int = 0) -> some View { modifier(Arrive(index: index)) }
}

private struct Arrive: ViewModifier {
    let index: Int
    @State private var here = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .opacity(here || reduceMotion ? 1 : 0)
            .offset(y: here || reduceMotion ? 0 : 12)
            .onAppear { withAnimation(OA.arrive(index)) { here = true } }
    }
}

/// A screen's top line: the wordmark, and (optionally) one quiet control on the right. No system navigation bar.
struct OATopBar<Trailing: View>: View {
    var onBack: (() -> Void)?
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack {
            if let onBack {
                Button(action: onBack) { Wordmark().frame(minHeight: 44) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Back")
            } else {
                Wordmark().frame(minHeight: 44)
            }
            Spacer()
            trailing
        }
    }
}

extension OATopBar where Trailing == EmptyView {
    init(onBack: (() -> Void)? = nil) { self.init(onBack: onBack) { EmptyView() } }
}

/// Keeps the edge-swipe back gesture alive once the navigation bar is hidden.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        viewControllers.count > 1
    }
}
