import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

/// One face for everyone, the web's treatment (web/lib/people.ts): a photo is taken fully to grey, then tinted so
/// shadows are #0B0D0A, mid-tones #7C7B6E and highlights #F6F7F0, keeping 13% of its own colour, with fine
/// grain, a darkened edge and one bone hairline just inside the rim. With no photo it is the person's initials
/// in the serif on a dark lit ground, finished the same way. Rendered once per person and cached.
enum FaceRenderer {
    private static let cache = NSCache<NSString, UIImage>()
    private static let context = CIContext()

    // Six grounds, all low in chroma, so a row of monograms varies without leaving the family.
    private static let grounds: [(UInt32, UInt32)] = [
        (0x565B4F, 0x151812), (0x5A564D, 0x181612), (0x4D5557, 0x121617),
        (0x55515A, 0x161419), (0x585B49, 0x16180F), (0x4E5750, 0x111512),
    ]

    static func image(name: String, photo: UIImage?, key: String, diameter: CGFloat) -> UIImage {
        let cacheKey = "\(key)-\(Int(diameter))" as NSString
        if let hit = cache.object(forKey: cacheKey) { return hit }
        let made = render(name: name, photo: photo, diameter: diameter)
        cache.setObject(made, forKey: cacheKey)
        return made
    }

    /// Whether a photo for this key is already rendered (so a view can skip the monogram flash).
    static func initials(of name: String) -> String {
        let words = name.split(separator: " ")
        let letters = words.count > 1 ? [words.first!, words.last!].compactMap(\.first) : words.prefix(1).compactMap(\.first)
        return letters.isEmpty ? "·" : String(letters).uppercased()
    }

    private static func render(name: String, photo: UIImage?, diameter: CGFloat) -> UIImage {
        let scale: CGFloat = 3
        let side = diameter * scale
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format)
        return renderer.image { ctx in
            let cg = ctx.cgContext
            let rect = CGRect(x: 0, y: 0, width: side, height: side)
            cg.addEllipse(in: rect)
            cg.clip()
            if let photo, let graded = grade(photo, side: side) {
                cg.draw(graded, in: rect)
            } else {
                drawGround(cg, name: name, side: side)
                drawInitials(name: name, side: side)
            }
            finish(cg, side: side)
        }
    }

    private static func grade(_ photo: UIImage, side: CGFloat) -> CGImage? {
        guard let source = CIImage(image: photo) else { return nil }
        // Crop to a square around where a face usually is (x 0.5, y 0.4), then fit to the size.
        let extent = source.extent
        let square = min(extent.width, extent.height)
        let originX = extent.minX + (extent.width - square) / 2
        let originY = extent.minY + max(0, min(extent.height - square, extent.height * (1 - 0.4) - square / 2))
        let cropped = source.cropped(to: CGRect(x: originX, y: originY, width: square, height: square))
            .transformed(by: CGAffineTransform(translationX: -originX, y: -originY))
        let fit = side / square
        let scaled = cropped.transformed(by: CGAffineTransform(scaleX: fit, y: fit))

        let mono = CIFilter.colorControls()
        mono.inputImage = scaled
        mono.saturation = 0
        mono.contrast = 1.05
        let tone = CIFilter.colorMap()
        tone.inputImage = mono.outputImage
        tone.gradientImage = toneRamp()

        // Keep 13% of the photo's own colour.
        let colour = CIFilter.colorMatrix()
        colour.inputImage = scaled
        colour.aVector = CIVector(x: 0, y: 0, z: 0, w: 0.13)
        let tinted = colour.outputImage?.composited(over: tone.outputImage ?? scaled) ?? scaled
        return context.createCGImage(tinted, from: CGRect(x: 0, y: 0, width: side, height: side))
    }

    private static func toneRamp() -> CIImage {
        let space = CGColorSpaceCreateDeviceRGB()
        let stops: [CGFloat] = [11, 13, 10, 1, 124, 123, 110, 1, 246, 247, 240, 1].map { $0 > 1 ? $0 / 255 : $0 }
        let gradient = CGGradient(colorSpace: space, colorComponents: stops, locations: [0, 0.5, 1], count: 3)!
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 256, height: 1))
        let image = renderer.image { ctx in
            ctx.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 256, y: 0), options: [])
        }
        return CIImage(image: image)!
    }

    private static func drawGround(_ cg: CGContext, name: String, side: CGFloat) {
        var hash: UInt32 = 5381
        for byte in name.utf8 { hash = (hash &* 33) &+ UInt32(byte) }
        let pair = grounds[Int(hash % UInt32(grounds.count))]
        let colors = [UIColor(Color(hex: pair.0)).cgColor, UIColor(Color(hex: pair.1)).cgColor] as CFArray
        let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
        cg.drawRadialGradient(
            gradient,
            startCenter: CGPoint(x: side * 0.36, y: side * 0.24), startRadius: side * 0.03,
            endCenter: CGPoint(x: side * 0.5, y: side * 0.52), endRadius: side * 0.8,
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
    }

    private static func drawInitials(name: String, side: CGFloat) {
        let text = initials(of: name)
        let size = side * (text.count == 1 ? 0.48 : 0.38)
        let font = UIFont(name: "Newsreader-Regular", size: size) ?? .systemFont(ofSize: size)
        let attributes: [NSAttributedString.Key: Any] = [
            .font: font, .foregroundColor: UIColor(OA.foreground).withAlphaComponent(0.94), .kern: -0.01 * size,
        ]
        let measured = (text as NSString).size(withAttributes: attributes)
        (text as NSString).draw(
            at: CGPoint(x: (side - measured.width) / 2, y: (side - measured.height) / 2 - side * 0.01), withAttributes: attributes
        )
    }

    /// Grain, a darkened edge, one hairline just inside the rim.
    private static func finish(_ cg: CGContext, side: CGFloat) {
        if let tile = grainTile() {
            cg.saveGState()
            cg.setAlpha(0.075 * 2.2)
            cg.setBlendMode(.overlay)
            cg.draw(tile, in: CGRect(x: 0, y: 0, width: 192, height: 192), byTiling: true)
            cg.restoreGState()
        }
        let shade = CGGradient(
            colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: [UIColor.black.withAlphaComponent(0).cgColor, UIColor.black.withAlphaComponent(0.4).cgColor] as CFArray,
            locations: [0, 1]
        )!
        cg.drawRadialGradient(
            shade, startCenter: CGPoint(x: side / 2, y: side * 0.46), startRadius: side * 0.26,
            endCenter: CGPoint(x: side / 2, y: side / 2), endRadius: side * 0.54, options: [.drawsAfterEndLocation]
        )
        cg.setStrokeColor(UIColor(OA.foreground).withAlphaComponent(0.18).cgColor)
        cg.setLineWidth(max(1, side / 240))
        let inset = side * (1 - 0.94) / 2
        cg.strokeEllipse(in: CGRect(x: inset, y: inset, width: side - inset * 2, height: side - inset * 2))
    }

    private static var grain: CGImage?
    private static func grainTile() -> CGImage? {
        if let grain { return grain }
        let noise = CIFilter.randomGenerator().outputImage?.cropped(to: CGRect(x: 0, y: 0, width: 192, height: 192))
        let mono = noise.flatMap { image -> CIImage? in
            let filter = CIFilter.colorControls()
            filter.inputImage = image
            filter.saturation = 0
            return filter.outputImage
        }
        grain = mono.flatMap { context.createCGImage($0, from: CGRect(x: 0, y: 0, width: 192, height: 192)) }
        return grain
    }
}

/// Loads a person's photo once and hands the same decoded image to every face that shows them.
@MainActor
enum FacePhotos {
    private static var images: [String: UIImage] = [:]
    private static var missing: Set<String> = []

    static func load(_ urlString: String) async -> UIImage? {
        if let hit = images[urlString] { return hit }
        guard !missing.contains(urlString), let url = URL(string: urlString), url.scheme?.hasPrefix("http") == true else { return nil }
        guard let (data, response) = try? await URLSession.shared.data(from: url),
              (response as? HTTPURLResponse)?.statusCode == 200, let image = UIImage(data: data)
        else {
            missing.insert(urlString)
            return nil
        }
        images[urlString] = image
        return image
    }
}

/// A face, or the dashed ring of nobody-yet. `lit` puts the accent ring around it, scaling in from 0.9.
struct OAFace: View {
    let name: String
    let photo: String?
    var size: CGFloat = 44
    var lit = false
    /// Nobody yet: an empty dashed ring.
    var empty = false

    @State private var loaded: UIImage?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if empty {
                Circle()
                    .strokeBorder(OA.controlEdge, style: StrokeStyle(lineWidth: 1.5, dash: [4, 5]))
                    .frame(width: size, height: size)
            } else {
                Image(uiImage: FaceRenderer.image(name: name, photo: loaded, key: "\(name)|\(photo ?? "")|\(loaded != nil)", diameter: size))
                    .resizable()
                    .frame(width: size, height: size)
                Circle()
                    .strokeBorder(OA.accent, lineWidth: 1.5)
                    .frame(width: size * 1.11, height: size * 1.11)
                    .scaleEffect(lit ? 1 : 0.9)
                    .opacity(lit ? 1 : 0)
                    .animation(reduceMotion ? nil : OA.ease(OA.Dur.arrive), value: lit)
            }
        }
        .frame(width: size * 1.12, height: size * 1.12)
        .task(id: photo) {
            guard let photo, !photo.isEmpty else { loaded = nil; return }
            loaded = await FacePhotos.load(photo)
        }
        .accessibilityHidden(true)
    }
}

/// One ring where the first face will be, breathing between 35% and 100% opacity over 1.6 s. Every wait is this.
struct OAWaiting: View {
    var size: CGFloat = 74
    @State private var on = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Circle()
            .strokeBorder(OA.controlEdge, lineWidth: 1.5)
            .frame(width: size, height: size)
            .scaleEffect(on ? 1 : 0.94)
            .opacity(on ? 1 : 0.35)
            .onAppear {
                guard !reduceMotion else { on = true; return }
                withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { on = true }
            }
            .accessibilityElement()
            .accessibilityLabel("Loading")
    }
}
