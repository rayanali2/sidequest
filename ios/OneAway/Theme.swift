import SwiftUI
import UIKit

/// OneAway's design system, the same one the web uses (web/app/globals.css, shown live at /design).
/// Two voices: the Newsreader serif speaks for people and the moments that matter; Instrument Sans does
/// the work. One colour, the lime accent, is kept for one meaning: found, yes, paid.
enum OA {
    static let background = Color(hex: 0x0A0B09)  // the field
    static let surface = Color(hex: 0x131511)  // inputs, rows
    static let surfaceRaised = Color(hex: 0x1B1E18)  // hover, selected, disabled controls
    static let foreground = Color(hex: 0xF4F5ED)  // type, names
    static let muted = Color(hex: 0xB3B7A9)  // supporting lines
    static let quiet = Color(hex: 0x8B8F81)  // facts said quietly
    static let accent = Color(hex: 0xD5FA9E)  // the signal
    static let accentHover = Color(hex: 0xE6FFBF)
    static let accentWash = Color(hex: 0xD5FA9E).opacity(0.1)
    static let onAccent = Color(hex: 0x131A0C)
    static let rule = Color(hex: 0x2B2F28)  // hairlines
    static let controlEdge = Color(hex: 0x5D6256)  // control borders
    static let warn = Color(hex: 0xFFB4A1)  // something to fix

    static let gutter: CGFloat = 20
    static let radius: CGFloat = 14  // --radius-md, every control
    static let controlHeight: CGFloat = 52  // --control-height

    /// --ease: things arrive fast and settle.
    static let ease = Animation.timingCurve(0.16, 1, 0.3, 1, duration: 0.32)
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

// MARK: - Type

/// Instrument Sans weights bundled in Fonts/ (static instances of the web's variable font).
enum OAWeight {
    case regular, medium, semibold

    var postScriptName: String {
        switch self {
        case .regular: "InstrumentSans-Regular"
        case .medium: "InstrumentSans-Medium"
        case .semibold: "InstrumentSans-SemiBold"
        }
    }
}

extension Font {
    /// The display serif: names, asks and the moments that matter. Scales with Dynamic Type.
    static func oaDisplay(_ size: CGFloat, relativeTo style: Font.TextStyle = .title) -> Font {
        .custom("Newsreader-Regular", size: size, relativeTo: style)
    }

    /// The serif italic, for a person's own words (a vouch).
    static func oaQuote(_ size: CGFloat, relativeTo style: Font.TextStyle = .title3) -> Font {
        .custom("Newsreader-Italic", size: size, relativeTo: style)
    }

    /// The interface sans.
    static func oaUI(_ size: CGFloat, _ weight: OAWeight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom(weight.postScriptName, size: size, relativeTo: style)
    }

    // The web's scale at phone width (--text-xs … --text-lg).
    static let oaXS = oaUI(13, relativeTo: .footnote)
    static let oaSM = oaUI(15, relativeTo: .subheadline)
    static let oaBase = oaUI(17)
    static let oaLG = oaUI(19, relativeTo: .title3)
}

extension View {
    /// A line in the display serif, with the web's tight display tracking (-0.024em).
    func oaDisplay(_ size: CGFloat, relativeTo style: Font.TextStyle = .title) -> some View {
        font(.oaDisplay(size, relativeTo: style)).tracking(-0.024 * size)
    }
}

// MARK: - Controls

/// The web's buttons: a lime pill for the one thing to do next, an outlined pill for the rest, a washed
/// pill with a check for something done. A trailing arrow says "this moves things on"; it is hidden from
/// VoiceOver and UI tests, so a button is still found by its words alone.
struct OAButtonStyle: ButtonStyle {
    enum Kind { case primary, secondary, done }

    var kind: Kind = .primary
    var arrow = true
    var fullWidth = true
    var compact = false

    func makeBody(configuration: Configuration) -> some View {
        Styled(configuration: configuration, style: self)
    }

    private struct Styled: View {
        let configuration: Configuration
        let style: OAButtonStyle
        @Environment(\.isEnabled) private var isEnabled

        var body: some View {
            HStack(spacing: 8) {
                configuration.label
                    .multilineTextAlignment(.center)
                if style.arrow {
                    Image(systemName: style.kind == .done ? "checkmark" : "arrow.right")
                        .font(.system(size: style.compact ? 11 : 13, weight: .semibold))
                        .accessibilityHidden(true)
                }
            }
            .font(.oaUI(style.compact ? 15 : 16, .semibold, relativeTo: .headline))
            .padding(.horizontal, style.compact ? 16 : 22)
            .padding(.vertical, 8)
            .frame(maxWidth: style.fullWidth ? .infinity : nil, minHeight: style.compact ? 40 : OA.controlHeight)
            .foregroundStyle(ink)
            .background(fill, in: Capsule())
            .overlay(Capsule().strokeBorder(edge, lineWidth: 1))
            .contentShape(Capsule())
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(OA.ease, value: configuration.isPressed)
        }

        private var ink: Color {
            guard isEnabled else { return OA.quiet }
            switch style.kind {
            case .primary: return OA.onAccent
            case .secondary: return OA.foreground
            case .done: return OA.accent
            }
        }

        private var fill: Color {
            switch style.kind {
            case .primary:
                guard isEnabled else { return OA.surfaceRaised }
                return configuration.isPressed ? OA.accentHover : OA.accent
            case .secondary: return configuration.isPressed ? OA.surfaceRaised : .clear
            case .done: return OA.accentWash
            }
        }

        private var edge: Color {
            switch style.kind {
            case .primary: return .clear
            case .secondary: return isEnabled ? OA.controlEdge : OA.rule
            case .done: return OA.accent.opacity(0.35)
            }
        }
    }
}

extension ButtonStyle where Self == OAButtonStyle {
    static var oaPrimary: OAButtonStyle { OAButtonStyle() }
    static var oaSecondary: OAButtonStyle { OAButtonStyle(kind: .secondary) }
    static func oa(_ kind: OAButtonStyle.Kind, arrow: Bool = true, fullWidth: Bool = true, compact: Bool = false) -> OAButtonStyle {
        OAButtonStyle(kind: kind, arrow: arrow, fullWidth: fullWidth, compact: compact)
    }
}

/// A quiet text action ("Use a different email").
struct OALinkStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.oaSM)
            .foregroundStyle(configuration.isPressed ? OA.foreground : OA.muted)
            .underline(true, color: OA.controlEdge)
            .padding(.vertical, 6)
            .contentShape(Rectangle())
    }
}

extension ButtonStyle where Self == OALinkStyle {
    static var oaLink: OALinkStyle { OALinkStyle() }
}

/// The web's inputs: a dark field, a fine border, the control height.
struct OAFieldStyle: TextFieldStyle {
    func _body(configuration: TextField<Self._Label>) -> some View {
        configuration
            .font(.oaBase)
            .foregroundStyle(OA.foreground)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(minHeight: OA.controlHeight)
            .background(OA.surface, in: RoundedRectangle(cornerRadius: OA.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: OA.radius, style: .continuous).strokeBorder(OA.controlEdge.opacity(0.7), lineWidth: 1))
    }
}

extension TextFieldStyle where Self == OAFieldStyle {
    static var oa: OAFieldStyle { OAFieldStyle() }
}

/// "Where · Toronto, this week": a quiet label on the left, the fact on the right.
struct OALabeledContentStyle: LabeledContentStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            configuration.label.font(.oaSM).foregroundStyle(OA.muted)
            Spacer(minLength: 12)
            configuration.content.font(.oaSM).foregroundStyle(OA.foreground).multilineTextAlignment(.trailing)
        }
    }
}

// MARK: - Surfaces

/// The field every screen sits on: near-black, with the faint glow the web puts behind a headline.
struct OABackdrop: View {
    var glow = true

    var body: some View {
        OA.background
            .overlay(alignment: .top) {
                if glow {
                    RadialGradient(
                        colors: [Color(hex: 0x262B1F).opacity(0.9), OA.background.opacity(0)],
                        center: .top, startRadius: 0, endRadius: 360
                    )
                    .frame(height: 440)
                    .scaleEffect(x: 1.6, y: 1, anchor: .top)
                }
            }
            .ignoresSafeArea()
    }
}

/// The brand mark: two people and the line between them (web/components/icons.tsx).
struct BrandGlyph: View {
    var size: CGFloat = 22

    var body: some View {
        Canvas { context, canvas in
            let s = canvas.width / 26
            var arc = Path()
            arc.move(to: CGPoint(x: 6.2 * s, y: 19.8 * s))
            arc.addCurve(
                to: CGPoint(x: 17.2 * s, y: 6.2 * s),
                control1: CGPoint(x: 6.2 * s, y: 11.4 * s),
                control2: CGPoint(x: 11.4 * s, y: 6.2 * s)
            )
            context.stroke(arc, with: .color(OA.accent), style: StrokeStyle(lineWidth: 1.6 * s, lineCap: .round))
            context.fill(Path(ellipseIn: CGRect(x: 3.6 * s, y: 17.2 * s, width: 5.2 * s, height: 5.2 * s)), with: .color(OA.accent))
            context.stroke(
                Path(ellipseIn: CGRect(x: 16.7 * s, y: 3.1 * s, width: 6.2 * s, height: 6.2 * s)),
                with: .color(OA.accent), lineWidth: 1.6 * s
            )
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// "oneaway." with its mark, as the web's masthead shows it.
struct Wordmark: View {
    var body: some View {
        HStack(spacing: 8) {
            BrandGlyph()
            Text("oneaway.").font(.oaUI(17, .semibold)).tracking(-0.5).foregroundStyle(OA.foreground)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("OneAway")
    }
}

/// A section's label, as the web labels a group: small, quiet, sentence case.
struct OAHeader: View {
    let title: String
    init(_ title: String) { self.title = title }

    var body: some View {
        Text(title).font(.oaUI(13, .medium, relativeTo: .footnote)).foregroundStyle(OA.quiet).textCase(nil)
    }
}

/// An empty or failed state: a serif line, a sentence, and what to do about it.
struct OAEmptyState<Actions: View>: View {
    let title: String
    let message: String
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).oaDisplay(30).foregroundStyle(OA.foreground)
            Text(message).font(.oaBase).foregroundStyle(OA.muted)
            actions.padding(.top, 10)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension OAEmptyState where Actions == EmptyView {
    init(title: String, message: String) {
        self.init(title: title, message: message) { EmptyView() }
    }
}

/// A face, or the web's monogram when there's no photo: serif initials on a raised disc.
struct OAFace: View {
    let name: String
    let photo: String?
    var size: CGFloat = 40

    var body: some View {
        AsyncImage(url: photo.flatMap(URL.init(string:))) { image in
            image.resizable().scaledToFill().grayscale(0.85)
        } placeholder: {
            ZStack {
                Circle().fill(OA.surfaceRaised)
                Text(initials).font(.oaDisplay(size * 0.42)).foregroundStyle(OA.muted)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(Circle().strokeBorder(OA.rule, lineWidth: 1))
        .accessibilityHidden(true)
    }

    private var initials: String {
        let letters = name.split(separator: " ").prefix(2).compactMap(\.first)
        return letters.isEmpty ? "·" : String(letters).uppercased()
    }
}

extension View {
    /// App-wide defaults: dark, the accent as tint, the interface sans as the body face.
    func oaChrome() -> some View {
        preferredColorScheme(.dark)
            .tint(OA.accent)
            .font(.oaBase)
            .labeledContentStyle(OALabeledContentStyle())
    }

    /// A List or Form on the backdrop instead of the system's grey.
    func oaList(glow: Bool = false) -> some View {
        scrollContentBackground(.hidden)
            .background(OABackdrop(glow: glow))
    }

    /// A row on a raised surface, divided by hairlines.
    func oaRow() -> some View {
        listRowBackground(OA.surface).listRowSeparatorTint(OA.rule)
    }

    /// A row with no card behind it: a headline, or a full-width button.
    func oaBareRow(_ insets: EdgeInsets = EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0)) -> some View {
        listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(insets)
    }
}

/// UIKit pieces SwiftUI styles through appearance: navigation bars and the segmented control.
enum OAAppearance {
    static func apply() {
        let ink = UIColor(OA.foreground)
        let title = UIFont(name: OAWeight.semibold.postScriptName, size: 17) ?? .systemFont(ofSize: 17, weight: .semibold)
        let large = UIFont(name: "Newsreader-Regular", size: 38) ?? .systemFont(ofSize: 34, weight: .bold)

        let bar = UINavigationBarAppearance()
        bar.configureWithOpaqueBackground()
        bar.backgroundColor = UIColor(OA.background)
        bar.shadowColor = UIColor(OA.rule)
        bar.titleTextAttributes = [.foregroundColor: ink, .font: title]
        bar.largeTitleTextAttributes = [.foregroundColor: ink, .font: large, .kern: -0.9]
        let edge = bar.copy()
        edge.configureWithTransparentBackground()
        edge.titleTextAttributes = bar.titleTextAttributes
        edge.largeTitleTextAttributes = bar.largeTitleTextAttributes
        UINavigationBar.appearance().standardAppearance = bar
        UINavigationBar.appearance().compactAppearance = bar
        UINavigationBar.appearance().scrollEdgeAppearance = edge

        let segments = UISegmentedControl.appearance()
        segments.selectedSegmentTintColor = UIColor(OA.accent)
        segments.backgroundColor = UIColor(OA.surface)
        let segmentFont = UIFont(name: OAWeight.medium.postScriptName, size: 14) ?? .systemFont(ofSize: 14, weight: .medium)
        segments.setTitleTextAttributes([.foregroundColor: UIColor(OA.onAccent), .font: segmentFont], for: .selected)
        segments.setTitleTextAttributes([.foregroundColor: UIColor(OA.muted), .font: segmentFont], for: .normal)
    }
}
