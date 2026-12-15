// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "ModelUsageMenu",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "ModelUsageMenu", targets: ["ModelUsageMenu"]),
        .library(name: "ModelUsageMenuCore", targets: ["ModelUsageMenuCore"]),
        .executable(name: "ModelUsageMenuCoreTests", targets: ["ModelUsageMenuCoreTests"]),
    ],
    targets: [
        .testTarget(
            name: "MenuBarInteractionTests",
            dependencies: ["ModelUsageMenuCore"],
            path: "Tests/MenuBarInteractionTests"
        ),
        .target(
            name: "ModelUsageMenuCore",
            path: "Sources/ModelUsageMenuCore"
        ),
        .executableTarget(
            name: "ModelUsageMenu",
            dependencies: ["ModelUsageMenuCore"],
            path: "Sources/ModelUsageMenu"
        ),
        .executableTarget(
            name: "ModelUsageMenuCoreTests",
            dependencies: ["ModelUsageMenuCore"],
            path: "Tests/ModelUsageMenuTests",
            resources: [.copy("Fixtures")]
        ),
    ]
)
