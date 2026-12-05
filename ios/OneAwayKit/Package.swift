// swift-tools-version: 5.10
import PackageDescription

// Everything the Requester app knows about the OneAway API: models, client, live events.
// No UI and no third-party code, so `swift test` runs on a Mac in seconds.
let package = Package(
    name: "OneAwayKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "OneAwayKit", targets: ["OneAwayKit"])],
    targets: [
        .target(name: "OneAwayKit"),
        .testTarget(name: "OneAwayKitTests", dependencies: ["OneAwayKit"], resources: [.copy("Fixtures")]),
    ]
)
