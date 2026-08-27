// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "ModelUsageMenu",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "ModelUsageMenu", targets: ["ModelUsageMenu"]),
    ],
    targets: [
        .executableTarget(
            name: "ModelUsageMenu",
            path: "Sources/ModelUsageMenu"
        ),
    ]
)
