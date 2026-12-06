// Renders ios/OneAway/Assets.xcassets/AppIcon.appiconset/AppIcon.png from the web's mark (web/app/icon.svg):
// full bleed (iOS applies its own corner mask), opaque (App Store Connect rejects alpha).
// Run: swift scripts/render-app-icon.swift ios/OneAway/Assets.xcassets/AppIcon.appiconset/AppIcon.png
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let size = 1024
let out = CommandLine.arguments[1]

func rgb(_ hex: UInt32) -> CGColor {
    CGColor(
        srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
        green: CGFloat((hex >> 8) & 0xFF) / 255,
        blue: CGFloat(hex & 0xFF) / 255,
        alpha: 1)
}

let space = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: space,
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!

ctx.setFillColor(rgb(0x0A0B09))  // --background
ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))

// SVG space is 32x32, y down. The mark's ink spans x 5.3…28.4, y 3.6…26.7 (23.1 square).
// Scale it to ~62% of the icon and centre it, so the ring clears the corner mask.
let inkMinX = 5.3, inkMinY = 3.6, inkSize = 23.1
let scale = (Double(size) * 0.62) / inkSize
let offset = (Double(size) - inkSize * scale) / 2
ctx.translateBy(x: 0, y: CGFloat(size))
ctx.scaleBy(x: 1, y: -1)  // y down, like the SVG
ctx.translateBy(x: offset - inkMinX * scale, y: offset - inkMinY * scale)
ctx.scaleBy(x: scale, y: scale)

let lime = rgb(0xD5FA9E)  // --accent

// <path d="M8.4 23.6c0-10 6.2-16.2 13-16.2"/> stroke 2, round caps
ctx.setStrokeColor(lime)
ctx.setLineWidth(2)
ctx.setLineCap(.round)
let arc = CGMutablePath()
arc.move(to: CGPoint(x: 8.4, y: 23.6))
arc.addCurve(
    to: CGPoint(x: 21.4, y: 7.4), control1: CGPoint(x: 8.4, y: 13.6), control2: CGPoint(x: 14.6, y: 7.4))
ctx.addPath(arc)
ctx.strokePath()

// <circle cx="24" cy="8" r="3.4"/> stroked: the person one away. Clear its middle first: the arc's
// round cap ends inside the ring, a nub you can't see at 32px but can at 1024.
ctx.setFillColor(rgb(0x0A0B09))
ctx.fillEllipse(in: CGRect(x: 24 - 3.4, y: 8 - 3.4, width: 6.8, height: 6.8))
ctx.strokeEllipse(in: CGRect(x: 24 - 3.4, y: 8 - 3.4, width: 6.8, height: 6.8))

// <circle cx="8.4" cy="23.6" r="3.1" fill/>: you
ctx.setFillColor(lime)
ctx.fillEllipse(in: CGRect(x: 8.4 - 3.1, y: 23.6 - 3.1, width: 6.2, height: 6.2))

let image = ctx.makeImage()!
let dest = CGImageDestinationCreateWithURL(
    URL(fileURLWithPath: out) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, image, nil)
precondition(CGImageDestinationFinalize(dest), "could not write \(out)")
print("wrote \(out)")
