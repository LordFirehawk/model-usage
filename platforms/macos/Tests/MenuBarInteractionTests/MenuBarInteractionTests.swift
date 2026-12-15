import AppKit
import SwiftUI
import XCTest
@testable import ModelUsageMenuCore

final class MenuBarInteractionTests: XCTestCase {
    @MainActor
    func testUnchangedMenuBarPresentationReusesImage() throws {
        _ = NSApplication.shared
        let delegate = AppDelegate()
        defer {
            delegate.applicationWillTerminate(Notification(name: NSApplication.willTerminateNotification))
        }
        let title = MenuBarTitle(title: "60% · 2h", tooltip: "Personal Claude", providerID: "claude")
        delegate.applyMenuBars([title])
        let button = try XCTUnwrap(delegate.statusItem?.button)
        let original = try XCTUnwrap(button.image)

        delegate.applyMenuBars([title])
        XCTAssertTrue(button.image === original)

        delegate.applyMenuBars([MenuBarTitle(title: "61% · 2h", tooltip: title.tooltip, providerID: "claude")])
        XCTAssertFalse(button.image === original)
    }

    @MainActor
    func testMenuBarButtonOpensAndClosesTray() async throws {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let delegate = AppDelegate()
        delegate.applicationDidFinishLaunching(Notification(name: NSApplication.didFinishLaunchingNotification))
        defer {
            delegate.applicationWillTerminate(Notification(name: NSApplication.willTerminateNotification))
        }
        delegate.popover.animates = false
        delegate.applyMenuBars([
            MenuBarTitle(title: "60% · 2h", tooltip: "Personal Claude", providerID: "claude"),
            MenuBarTitle(title: "W 40% · 4d", tooltip: "Work Cursor", providerID: "cursor"),
        ])
        let item = try XCTUnwrap(delegate.statusItem)
        let button = try XCTUnwrap(item.button)
        XCTAssertEqual(MenuBarTitle.combined([
            MenuBarTitle(title: "60% · 2h", tooltip: "Personal Claude", providerID: "claude"),
            MenuBarTitle(title: "W 40% · 4d", tooltip: "Work Cursor", providerID: "cursor"),
        ]).title, "Claude 60% · 2h\nW Cursor 40% · 4d")
        XCTAssertEqual(button.imagePosition, .imageOnly)
        XCTAssertNotNil(button.image)
        XCTAssertEqual(button.toolTip, "Personal Claude\nWork Cursor")
        do {
            for _ in 0..<50 {
                if (button.window?.frame.height ?? 0) > 0 { break }
                try await Task.sleep(nanoseconds: 10_000_000)
            }
            button.performClick(nil)
            for _ in 0..<50 {
                if delegate.popover.isShown { break }
                try await Task.sleep(nanoseconds: 10_000_000)
            }
            XCTAssertTrue(delegate.popover.isShown, "The combined menu-bar item must open the tray")
            delegate.applicationDidResignActive(Notification(name: NSApplication.didResignActiveNotification))
            for _ in 0..<50 {
                if !delegate.popover.isShown { break }
                try await Task.sleep(nanoseconds: 10_000_000)
            }
            XCTAssertFalse(delegate.popover.isShown, "Switching away from the app must dismiss the tray")
            if delegate.popover.isShown { delegate.popover.performClose(nil) }
            button.performClick(nil)
            for _ in 0..<50 {
                if delegate.popover.isShown { break }
                try await Task.sleep(nanoseconds: 10_000_000)
            }
            button.performClick(nil)
            for _ in 0..<50 {
                if !delegate.popover.isShown { break }
                try await Task.sleep(nanoseconds: 10_000_000)
            }
            XCTAssertFalse(delegate.popover.isShown, "Activating it again must close the tray")
        }
        delegate.applyMenuBars([MenuBarTitle(title: "60% · 2h", tooltip: "Personal Claude", providerID: "claude")])
        XCTAssertTrue(delegate.statusItem === item, "Changing selections must reuse the same menu-bar item")
        XCTAssertEqual(button.toolTip, "Personal Claude")
        XCTAssertNotNil(button.image)
    }
}

@MainActor
final class MenuBarDisplayTests: XCTestCase {
    func testRowsAndIconShareTheVerticalCenter() {
        for height: CGFloat in [24, 33] {
            let display = MenuBarDisplay(columns: [["Gemini 100% · 5h 1m", "Claude 69% · 13m"]], height: height)
            XCTAssertEqual(display.iconFrame.midY, height / 2, accuracy: 0.01)
            XCTAssertEqual(display.rowFrames.count, 2)
            let block = display.rowFrames.reduce(NSRect.null) { $0.union($1) }
            XCTAssertEqual(block.midY, height / 2, accuracy: 0.01)
            XCTAssertGreaterThanOrEqual(block.minY, 0)
            XCTAssertLessThanOrEqual(block.maxY, height)
            XCTAssertEqual(display.rowFrames[0].minX, display.rowFrames[1].minX)
            XCTAssertLessThanOrEqual(block.maxX, display.size.width)
            let data = display.image(providerID: nil).tiffRepresentation
            XCTAssertNotNil(data)
            capture(display, name: "menu-display-\(Int(height))")
        }
    }

    private static let lines = ["Gemini 82% 3h", "Claude 60% 2h", "Qwen 69% 12d !", "W Cursor 40% 4d"]

    func testOneAndTwoIndicatorsStackInOneColumn() {
        let one = MenuBarDisplay(columns: [["Gemini 82% · 3h 12m"]], height: 24)
        XCTAssertEqual(one.columnFrames.count, 1)
        XCTAssertEqual(one.rowFrames.count, 1)
        XCTAssertEqual(one.rowFrames[0].midY, 12, accuracy: 0.01)
        let two = MenuBarDisplay(columns: [["Gemini 82% · 3h 12m", "Claude 60% · 2h 5m"]], height: 24)
        XCTAssertEqual(two.columnFrames.count, 1)
        XCTAssertEqual(two.rowFrames[0].minX, two.rowFrames[1].minX)
        XCTAssertGreaterThan(two.rowFrames[0].minY, two.rowFrames[1].minY, "A sits above B")
        XCTAssertEqual(two.rowFrames[0].minX, 22, "text starts right after the icon, as before")
    }

    func testThreeIndicatorsAddASecondColumnAlignedWithTheFirstRow() {
        let title = MenuBarTitle(title: "", tooltip: "", lines: Array(Self.lines.prefix(3)))
        XCTAssertEqual(title.columns, [["Gemini 82% 3h", "Claude 60% 2h"], ["Qwen 69% 12d !"]])
        let display = MenuBarDisplay(title: title, height: 24)
        XCTAssertEqual(display.columnFrames.count, 2)
        XCTAssertEqual(display.rowFrames.count, 3)
        XCTAssertEqual(display.rowFrames[2].minY, display.rowFrames[0].minY, accuracy: 0.01, "C lines up with A")
        XCTAssertEqual(display.columnFrames[1].minX - display.columnFrames[0].maxX, MenuBarDisplay.columnGap, accuracy: 0.01)
        XCTAssertEqual(display.columnFrames[0].width, max(display.rowFrames[0].width, display.rowFrames[1].width))
        XCTAssertEqual(display.size.width, display.columnFrames[1].maxX + MenuBarDisplay.trailing, accuracy: 0.01)
        capture(display, name: "menu-display-3")
    }

    func testFourIndicatorsFillBothColumns() {
        let title = MenuBarTitle(title: "", tooltip: "", lines: Self.lines)
        let display = MenuBarDisplay(title: title, height: 24)
        XCTAssertEqual(display.columnFrames.count, 2)
        XCTAssertEqual(display.rowFrames.count, 4)
        XCTAssertEqual(display.rowFrames[0].minX, display.rowFrames[1].minX)
        XCTAssertEqual(display.rowFrames[2].minX, display.rowFrames[3].minX)
        XCTAssertGreaterThan(display.rowFrames[2].minX, display.rowFrames[1].maxX)
        XCTAssertEqual(display.rowFrames[1].minY, display.rowFrames[3].minY, accuracy: 0.01, "D lines up with B")
        let block = display.rowFrames.reduce(NSRect.null) { $0.union($1) }
        XCTAssertEqual(block.midY, 12, accuracy: 0.01)
        XCTAssertEqual(display.iconFrame.midY, 12, accuracy: 0.01)
        XCTAssertLessThanOrEqual(block.maxX, display.size.width)
        capture(display, name: "menu-display-4")
    }

    func testBackdropCoversTheContentAndIsNotATemplate() {
        let title = MenuBarTitle(title: "", tooltip: "", lines: Self.lines)
        for height: CGFloat in [24, 37] {
            let display = MenuBarDisplay(title: title, height: height)
            let pill = display.backdropFrame
            let block = display.rowFrames.reduce(display.iconFrame) { $0.union($1) }
            XCTAssertGreaterThanOrEqual(pill.minY, 0)
            XCTAssertLessThanOrEqual(pill.maxY, height)
            XCTAssertEqual(pill.midY, height / 2, accuracy: 0.01)
            XCTAssertLessThanOrEqual(pill.minY, block.minY)
            XCTAssertGreaterThanOrEqual(pill.maxY, block.maxY)
            XCTAssertEqual(pill.width, display.size.width)
        }
        let display = MenuBarDisplay(title: title, height: 24)
        XCTAssertTrue(display.image(providerID: nil).isTemplate, "No backdrop keeps the automatic template ink")
        XCTAssertFalse(display.image(providerID: nil, backdrop: .dark).isTemplate)
        XCTAssertEqual(MenuBarBackdrop(appearance: NSAppearance(named: .darkAqua)!), .dark)
        XCTAssertEqual(MenuBarBackdrop(appearance: NSAppearance(named: .aqua)!), .light)
        captureOnBusyWallpaper(display, name: "menu-backdrop")
    }

    /// Writes the display over a light/dark stripe pattern, without and with each backdrop.
    private func captureOnBusyWallpaper(_ display: MenuBarDisplay, name: String) {
        guard let directory = ProcessInfo.processInfo.environment["MODEL_USAGE_CAPTURE_DIR"] else { return }
        let scale: CGFloat = 3
        let variants: [(String, NSImage)] = [
            ("none-darktext", display.image(providerID: "cursor", ink: .black)),
            ("none-lighttext", display.image(providerID: "cursor", ink: .white)),
            ("dark", display.image(providerID: "cursor", backdrop: .dark)),
            ("light", display.image(providerID: "cursor", backdrop: .light)),
        ]
        for (suffix, image) in variants {
            let pixels = NSSize(width: display.size.width * scale, height: display.size.height * scale)
            let capture = NSImage(size: pixels, flipped: false) { rect in
                for i in stride(from: 0, to: Int(rect.width), by: 14) {
                    (i / 14 % 2 == 0 ? NSColor(white: 0.92, alpha: 1) : NSColor(white: 0.35, alpha: 1)).setFill()
                    NSRect(x: CGFloat(i), y: 0, width: 14, height: rect.height).fill()
                }
                image.draw(in: rect)
                return true
            }
            guard let tiff = capture.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:]) else { continue }
            try? png.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name)-\(suffix).png"))
        }
    }

    /// Writes the display (dark text on white) when MODEL_USAGE_CAPTURE_DIR is set.
    private func capture(_ display: MenuBarDisplay, name: String) {
        guard let directory = ProcessInfo.processInfo.environment["MODEL_USAGE_CAPTURE_DIR"] else { return }
        let scale: CGFloat = 3
        let image = display.image(providerID: nil)
        let pixels = NSSize(width: display.size.width * scale, height: display.size.height * scale)
        let capture = NSImage(size: pixels, flipped: false) { rect in
            NSColor.white.setFill()
            rect.fill()
            image.draw(in: rect)
            return true
        }
        if let data = capture.tiffRepresentation, let bitmap = NSBitmapImageRep(data: data),
           let png = bitmap.representation(using: .png, properties: [:]) {
            try? png.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    func testSpentTodayRemainsASelectableCursorMetric() {
        XCTAssertTrue(MenuBarPin.allCases.contains(.workDaily))
        XCTAssertEqual(MenuBarPin.workDaily.providerID, "cursor")
        XCTAssertTrue(MenuBarPin.workDaily.title.contains("Spent today"))
    }

    func testRetiredPinsAreUnavailable() {
        for id in ["personal:muse", "personal:qwen", "personal:antigravity-argon"] {
            XCTAssertNil(MenuBarPin(rawValue: id))
        }
    }
}

@MainActor
final class QwenCardTests: XCTestCase {
    func testNestedCodexAndSegmentedClaude() throws {
        try renderCard(primary: 100, weekly: 80)
        try renderCard(primary: 60, weekly: 15)
        try renderCard(primary: 12, weekly: 43)
    }

    private func renderCard(primary: Int, weekly: Int) throws {
        let now = Date()
        func stamp(_ date: Date) -> String {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return formatter.string(from: date)
        }
        func limit(_ id: String, _ name: String, _ remaining: Int, hours: Double) -> [String: Any] {
            ["id": id, "name": name, "remainingPercent": remaining, "valueLabel": "\(remaining)% remaining",
             "resetsAt": stamp(now.addingTimeInterval(hours * 3600))]
        }
        func provider(_ id: String, _ name: String, _ plan: String, _ limits: [[String: Any]], source: String = "local-cli") -> [String: Any] {
            ["id": id, "displayName": name, "plan": plan, "available": true, "source": source,
             "lastUpdated": stamp(now), "limits": limits]
        }
        var codex = provider("codex", "Codex", "Plus", [limit("primary", "5 hour", primary, hours: 0.5), limit("secondary", "Weekly", weekly, hours: 119)])
        codex["manualResets"] = ["count": 2, "expiries": [stamp(now.addingTimeInterval(7200)), stamp(now.addingTimeInterval(3600))]]
        var qwenLimit = limit("monthly", "Monthly credits", 69, hours: 12 * 24 + 3)
        qwenLimit["valueLabel"] = "31% used · 13,950 / 45,000 credits (est.)"
        let json: [String: Any] = [
            "schemaVersion": 1, "selectedProvider": "codex", "selectedProviderName": "Codex", "available": true,
            "refreshedAt": stamp(now), "ranking": [], "freeModels": [],
            "menuBarPins": ["personal:antigravity", "personal:claude", "personal:cursor", "personal:codex"],
            "providers": [
                codex,
                provider("claude", "Claude", "Max", [limit("five_hour", "5 hour", primary, hours: 2.1), limit("seven_day", "Weekly", weekly, hours: 60)]),
                provider("antigravity", "Google", "AI Pro", [
                    limit("gemini-5h", "Gemini 5 hour", 82, hours: 3.2), limit("gemini-weekly", "Gemini weekly", 64, hours: 100),
                    limit("3p-5h", "GPT / Claude 5 hour", 63, hours: 4), limit("3p-weekly", "GPT / Claude weekly", 90, hours: 100),
                ]),
                provider("cursor", "Cursor", "Pro", [limit("cursor-models", "Cursor models", 30, hours: 36), limit("api-models", "API models", 90, hours: 36)]),
                provider("qwen", "Qwen", "Essential", [qwenLimit], source: "estimated"),
            ],
        ]
        let value = try LoopbackClient.parsePersonal(JSONSerialization.data(withJSONObject: json), receivedAt: now)
        let resets = try XCTUnwrap(value.providers.first?.manualResets)
        XCTAssertEqual(resets.active(at: now)?.count, 2)
        XCTAssertEqual(resets.active(at: now.addingTimeInterval(3700))?.count, 1)
        XCTAssertNil(resets.active(at: now.addingTimeInterval(7300)))
        XCTAssertEqual(providerRows(value.providers.map(\.id)), [["codex", "claude"], ["cursor"], ["antigravity"]])
        XCTAssertEqual(value.menuBarPins?.count, 4)
        guard let directory = ProcessInfo.processInfo.environment["MODEL_USAGE_CAPTURE_DIR"] else { return }
        let session = Session(
            client: LoopbackClient(base: URL(string: "http://127.0.0.1:3999")!, personal: { _ in value }, work: { _ in throw FeedError.unreachable }),
            defaults: UserDefaults(suiteName: "model-usage.qwen-card-render")!
        )
        for scheme in [ColorScheme.light, .dark] {
            let view = ProvidersList(session: session, capacity: value)
                .padding(10)
                .frame(width: PopoverSize.width)
                .background(scheme == .dark ? Color(white: 0.16) : Color(white: 0.96))
                .environment(\.colorScheme, scheme)
            let renderer = ImageRenderer(content: view)
            renderer.scale = 2
            let image = try XCTUnwrap(renderer.nsImage)
            let data = try XCTUnwrap(image.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?.representation(using: .png, properties: [:]))
            try data.write(to: URL(fileURLWithPath: directory).appendingPathComponent("popover-codex-\(primary)-\(scheme == .dark ? "dark" : "light").png"))
        }
        let titles = value.menuBarPins!.map { MenuBarTitle(pin: $0, personal: .current(value), work: .connecting, daily: .connecting, now: now) }
        for count in [3, 4] {
            let combined = MenuBarTitle.combined(Array(titles.prefix(count)))
            let display = MenuBarDisplay(title: combined, height: 24)
            let scale: CGFloat = 3
            let icon = display.image(providerID: combined.providerID)
            let canvas = NSImage(size: NSSize(width: display.size.width * scale, height: display.size.height * scale), flipped: false) { rect in
                NSColor(white: 0.92, alpha: 1).setFill()
                rect.fill()
                icon.draw(in: rect)
                return true
            }
            let data = try XCTUnwrap(canvas.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?.representation(using: .png, properties: [:]))
            try data.write(to: URL(fileURLWithPath: directory).appendingPathComponent("menu-bar-\(count)-indicators.png"))
        }
    }
}
