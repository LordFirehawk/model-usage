import AppKit
import Foundation
import ModelUsageMenuCore

struct Stamp: Freshness, Hashable {
    var producedAt: Date
}

enum FeedCases {
    @MainActor
    static func staleKeepsValue() async throws {
        actor Calls {
            var count = 0
            func next() throws -> Stamp {
                count += 1
                if count == 1 {
                    return Stamp(producedAt: Date(timeIntervalSince1970: 100))
                }
                throw FeedError.unreachable
            }
        }
        let calls = Calls()
        let feed = Feed<Stamp> { _ in try await calls.next() }
        feed.load(.cached)
        try await waitUntil { if case .current = feed.state { return true }; return false }
        feed.load(.live)
        try await waitUntil { feed.inFlight.contains(.live) }
        try await waitUntil { feed.inFlight.isEmpty }
        guard case .stale(let value, _) = feed.state else {
            throw TestFailure.message("expected stale state, got \(feed.state)")
        }
        try expectEqual(value.producedAt, Date(timeIntervalSince1970: 100))
    }

    @MainActor
    static func dropsOlder() async throws {
        let feed = Feed<Stamp> { mode in
            switch mode {
            case .cached: return Stamp(producedAt: Date(timeIntervalSince1970: 200))
            case .live, .liveFreeModels: return Stamp(producedAt: Date(timeIntervalSince1970: 100))
            }
        }
        feed.load(.cached)
        try await waitUntil { if case .current = feed.state { return true }; return false }
        feed.load(.live)
        try await waitUntil { feed.inFlight.isEmpty }
        guard case .current(let value) = feed.state else {
            throw TestFailure.message("expected current state, got \(feed.state)")
        }
        try expectEqual(value.producedAt, Date(timeIntervalSince1970: 200))
    }

    @MainActor
    static func twoLivesDoNotOverlap() async throws {
        actor Gate {
            var gate: CheckedContinuation<Void, Never>?
            var isOpen = false
            func waitOrOpen() async {
                if isOpen { return }
                await withCheckedContinuation { gate = $0 }
            }
            func open() {
                isOpen = true
                gate?.resume()
                gate = nil
            }
        }
        let gate = Gate()
        let feed = Feed<Stamp> { _ in
            await gate.waitOrOpen()
            return Stamp(producedAt: Date())
        }
        feed.load(.live)
        try await waitUntil { feed.inFlight.contains(.live) }
        feed.load(.live)
        await gate.open()
        try await waitUntil { feed.inFlight.isEmpty }
        guard case .current = feed.state else {
            throw TestFailure.message("expected current")
        }
    }

    @MainActor
    static func cachedOverlapsLive() async throws {
        let seen = ModeLog()
        let feed = Feed<Stamp> { mode in
            await seen.addPersonal(mode)
            if mode == .live {
                try await Task.sleep(nanoseconds: 30_000_000)
            }
            return Stamp(producedAt: Date())
        }
        feed.load(.live)
        try await waitUntil { feed.inFlight.contains(.live) }
        feed.load(.cached)
        try await waitUntil { feed.inFlight.isEmpty }
        let modes = await seen.snapshot()
        try expect(modes.contains(.live), "expected live fetch")
        try expect(modes.contains(.cached), "expected cached fetch")
    }
}

enum MenuBarCases {
    static func connecting() throws {
        let title = MenuBarTitle(.connecting)
        try expectEqual(title.title, "—")
        try expectEqual(title.tooltip, "Connecting to 127.0.0.1:3999")
        try expect(title.tint == nil, "connecting has no tint")
        try expect(title.providerID == nil, "connecting has no providerID")
    }

    static func offline() throws {
        let title = MenuBarTitle(.offline(.unreachable))
        try expectEqual(title.title, "—")
        try expectEqual(title.tooltip, "Model Usage is not reachable on 127.0.0.1:3999")
        try expect(title.providerID == nil, "offline has no providerID")
    }

    static func capacity() throws {
        let capacity = try LoopbackClient.parsePersonal(fixtureData("tray-happy"), receivedAt: Date())
        let title = MenuBarTitle(.current(capacity))
        try expectEqual(title.title, "89% · 4h 44m")
        try expectEqual(title.tint, Optional(Percent(clamping: 89)))
        try expect(title.tooltip.contains("Codex"), title.tooltip)
        try expect(title.tooltip.contains("resets in 4h 44m"), title.tooltip)
        try expectEqual(title.providerID, "codex")
    }

    static func unavailable() throws {
        let capacity = try LoopbackClient.parsePersonal(
            fixtureData("tray-cursor-no-five-hour"),
            receivedAt: Date()
        )
        let title = MenuBarTitle(.current(capacity))
        try expectEqual(title.title, "n/a")
        try expect(title.tint == nil, "unavailable has no tint")
        try expect(title.tooltip.contains("Cursor unavailable"), title.tooltip)
        try expectEqual(title.providerID, "cursor")
    }

    static func staleTooltip() throws {
        let capacity = try LoopbackClient.parsePersonal(fixtureData("tray-happy"), receivedAt: Date())
        let title = MenuBarTitle(.stale(capacity, .unreachable))
        try expectEqual(title.title, "89% · 4h 44m")
        try expect(title.tooltip.contains("cached"), title.tooltip)
        try expectEqual(title.providerID, "codex")
    }

    static func workDailyValue() throws {
        let data = Data("""
        {"scannedAt":"2026-08-26T18:00:00.000Z","date":"2026-08-26","teamName":"Acme Engineering","userId":1,"events":7,"apiCostCents":250}
        """.utf8)
        let work = try LoopbackClient.parseWorkDailyValue(data, receivedAt: Date())
        let title = MenuBarTitle(work: .current(work))
        try expectEqual(title.title, "$2.50")
        try expectEqual(title.tooltip, "Today's work API value · Acme Engineering")
        try expectEqual(title.providerID, "cursor")
        try expect(title.tint == nil, "work value has no capacity tint")
    }

    static func capacityTintBands() throws {
        try expectEqual(CapacityTint.hex(for: Percent(clamping: 89)), "38bdf8")
        try expectEqual(CapacityTint.hex(for: Percent(clamping: 48)), "facc15")
        try expectEqual(CapacityTint.hex(for: Percent(clamping: 10)), "fb7185")
    }

    static func menuBarInkParse() throws {
        try expectEqual(MenuBarInk.parse(nil), .automatic)
        try expectEqual(MenuBarInk.parse(""), .automatic)
        try expectEqual(MenuBarInk.parse("automatic"), .automatic)
        try expectEqual(MenuBarInk.parse("nope"), .automatic)
        try expectEqual(MenuBarInk.parse("#fff"), .custom(hex: "FFFFFF"))
        try expectEqual(MenuBarInk.parse("00ff00"), .custom(hex: "00FF00"))
        try expectEqual(MenuBarInk.parse("#64D2FF"), .custom(hex: "64D2FF"))
        try expectEqual(MenuBarInk.automatic.storedValue, "automatic")
        try expectEqual(MenuBarInk.custom(hex: "FFFFFF").storedValue, "FFFFFF")
    }
}

enum ProviderIconCases {
    static func providerIcons() throws {
        let codex = ProviderIcon.image(for: "codex")
        try expect(codex != nil, "expected codex image")
        try expect(codex?.isTemplate == true, "expected codex image template")

        let openAI = ProviderIcon.image(for: "openai")
        try expect(openAI != nil, "expected openai image")
        try expect(openAI?.isTemplate == true, "expected openai image template")

        let claude = ProviderIcon.image(for: "claude")
        try expect(claude != nil, "expected claude image")
        try expect(claude?.isTemplate == true, "expected claude image template")

        let anthropic = ProviderIcon.image(for: "anthropic")
        try expect(anthropic != nil, "expected anthropic image")
        try expect(anthropic?.isTemplate == true, "expected anthropic image template")

        let cursor = ProviderIcon.image(for: "cursor")
        try expect(cursor != nil, "expected cursor image")
        try expect(cursor?.isTemplate == true, "expected cursor image template")

        let antigravity = ProviderIcon.image(for: "antigravity")
        try expect(antigravity != nil, "expected antigravity image")
        try expect(antigravity?.isTemplate == true, "expected antigravity image template")

        let muse = ProviderIcon.image(for: "muse")
        try expect(muse != nil, "expected muse image")
        try expect(muse?.isTemplate == true, "expected muse image template")

        let fallback = ProviderIcon.image(for: "unknown-provider")
        try expect(fallback != nil, "expected fallback image")
        try expect(fallback?.isTemplate == true, "expected fallback image template")

        let nilFallback = ProviderIcon.image(for: nil)
        try expect(nilFallback != nil, "expected nil fallback image")
        try expect(nilFallback?.isTemplate == true, "expected nil fallback image template")
    }

    static func tinting() throws {
        let codex = ProviderIcon.image(for: "codex")
        let tinted = ProviderIcon.tint(codex, with: .red)
        try expect(tinted != nil, "expected tinted image")
        try expect(tinted?.isTemplate == false, "expected non-template tinted image")
    }
}

enum SessionCases {
    @MainActor
    static func freeTabRefreshRequestsCatalog() async throws {
        let seen = ModeLog()
        let personalValue = try LoopbackClient.parsePersonal(try fixtureData("tray-happy"), receivedAt: Date())
        let session = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { mode in
                    await seen.addPersonal(mode)
                    return personalValue
                },
                work: { _ in throw FeedError.unreachable }
            ),
            defaults: isolatedDefaults("free-refresh")
        )
        session.scope = .personal(.free)
        session.refresh()
        try await waitUntil { await seen.personal().count == 1 }
        try expectEqual(await seen.personal(), [.liveFreeModels])
    }

    @MainActor
    static func scopeRoundTrip() throws {
        let defaults = UserDefaults(suiteName: "model-usage.session-tests")!
        defaults.removePersistentDomain(forName: "model-usage.session-tests")
        let session = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { _ in throw FeedError.unreachable },
                work: { _ in throw FeedError.unreachable }
            ),
            defaults: defaults
        )
        session.scope = .personal(.best)
        session.scope = .work(returnTo: .best)
        try expectEqual(session.scope.personalTab, .best)
        try expect(session.scope.isWork, "expected work scope")
        try expectEqual(session.scope.fullWindow, .workCursor)
        session.scope = .personal(session.scope.personalTab)
        try expectEqual(session.scope, .personal(.best))
        try expectEqual(defaults.string(forKey: "modelUsage.scope"), Optional("personal.best"))
    }

    @MainActor
    static func workTabDefaultsToMeAndPersists() throws {
        let defaults = isolatedDefaults("work-tab")
        let session = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { _ in throw FeedError.unreachable },
                work: { _ in throw FeedError.unreachable }
            ),
            defaults: defaults
        )
        try expectEqual(session.workTab, .me)
        session.workTab = .team
        try expectEqual(defaults.string(forKey: "modelUsage.workTab"), Optional("team"))
        let again = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { _ in throw FeedError.unreachable },
                work: { _ in throw FeedError.unreachable }
            ),
            defaults: defaults
        )
        try expectEqual(again.workTab, .team)
    }

    @MainActor
    static func menuBarInkDefaultsToAutomaticAndPersists() throws {
        let defaults = isolatedDefaults("menubar-ink")
        let session = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { _ in throw FeedError.unreachable },
                work: { _ in throw FeedError.unreachable }
            ),
            defaults: defaults
        )
        try expectEqual(session.menuBarInk, .automatic)
        session.menuBarInk = .custom(hex: "FFFFFF")
        try expectEqual(defaults.string(forKey: "modelUsage.menuBarInk"), Optional("FFFFFF"))
        let again = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { _ in throw FeedError.unreachable },
                work: { _ in throw FeedError.unreachable }
            ),
            defaults: defaults
        )
        try expectEqual(again.menuBarInk, .custom(hex: "FFFFFF"))
    }

    @MainActor
    static func menuBarSourceDefaultsToPersonalAndPersists() throws {
        let defaults = isolatedDefaults("menubar-source")
        let client = LoopbackClient(
            base: URL(string: "http://127.0.0.1:3999")!,
            personal: { _ in throw FeedError.unreachable },
            work: { _ in throw FeedError.unreachable }
        )
        let session = Session(client: client, defaults: defaults)
        try expectEqual(session.menuBarSource, .personal)
        session.menuBarSource = .workDailyValue
        try expectEqual(defaults.string(forKey: "modelUsage.menuBarSource"), Optional("workDailyValue"))
        let again = Session(client: client, defaults: defaults)
        try expectEqual(again.menuBarSource, .workDailyValue)
    }

    @MainActor
    static func popoverDidOpenLoadsBothCached() async throws {
        let seen = ModeLog()
        let personalValue = try LoopbackClient.parsePersonal(try fixtureData("tray-happy"), receivedAt: Date())
        let workValue = try LoopbackClient.parseWork(try fixtureData("work-snapshot"), receivedAt: Date())
        let session = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { mode in
                    await seen.addPersonal(mode)
                    return personalValue
                },
                work: { mode in
                    await seen.addWork(mode)
                    return workValue
                }
            ),
            defaults: isolatedDefaults("popover-open")
        )
        session.popoverDidOpen()
        try await waitUntil {
            session.personal.state.value != nil && session.work.state.value != nil
        }
        try expectEqual(await seen.personal(), [.cached])
        try expectEqual(await seen.work(), [.cached])
    }

    @MainActor
    static func refreshAndTimerArePersonalLiveUntilWorkIsVisible() async throws {
        let seen = ModeLog()
        let personalValue = try LoopbackClient.parsePersonal(try fixtureData("tray-happy"), receivedAt: Date())
        let workValue = try LoopbackClient.parseWork(try fixtureData("work-snapshot"), receivedAt: Date())
        let session = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { mode in
                    await seen.addPersonal(mode)
                    return personalValue
                },
                work: { mode in
                    await seen.addWork(mode)
                    return workValue
                }
            ),
            defaults: isolatedDefaults("refresh-policy")
        )
        session.startBackgroundSync()
        defer { session.stopBackgroundSync() }
        try await waitUntil { session.personal.state.value != nil }
        try expectEqual(await seen.personal(), [.live])
        try expect(await seen.work().isEmpty, "work must not be on the 30s timer")

        session.refresh()
        try await waitUntil { await seen.personal().count == 2 }
        try expectEqual(await seen.personal(), [.live, .live])
        try expect(await seen.work().isEmpty, "refresh on personal must not hit work")

        session.scope = .work(returnTo: .usage)
        try await waitUntil { session.work.state.value != nil }
        await seen.reset()
        session.refresh()
        try await waitUntil { await seen.work() == [.live] }
        try expect(await seen.personal().isEmpty, "refresh on work must not hit personal")
        try expectEqual(await seen.work(), [.live])
    }
}

enum CopilotSessionCases {
    @MainActor
    static func copilotTabLoadsAndRefreshesOnlyCopilot() async throws {
        let seen = ModeLog()
        let personalValue = try LoopbackClient.parsePersonal(try fixtureData("tray-happy"), receivedAt: Date())
        let workValue = try LoopbackClient.parseWork(try fixtureData("work-snapshot"), receivedAt: Date())
        let copilotValue = try LoopbackClient.parseCopilot(try fixtureData("copilot-snapshot"), receivedAt: Date())
        let session = Session(
            client: LoopbackClient(
                base: URL(string: "http://127.0.0.1:3999")!,
                personal: { _ in personalValue },
                work: { mode in
                    await seen.addWork(mode)
                    return workValue
                },
                copilot: { mode in
                    await seen.addCopilot(mode)
                    return copilotValue
                }
            ),
            defaults: isolatedDefaults("copilot-tab")
        )
        session.popoverDidOpen()
        try await waitUntil { session.work.state.value != nil }
        try expect(await seen.copilot().isEmpty, "copilot must not load while its tab is hidden")

        session.scope = .work(returnTo: .usage)
        await seen.reset()
        session.workTab = .copilot
        try await waitUntil { session.copilot.state.value != nil }
        try expectEqual(await seen.copilot(), [.cached])

        await seen.reset()
        session.refresh()
        try await waitUntil { await seen.copilot() == [.live] }
        try expect(await seen.work().isEmpty, "refresh on Copilot must not rescan Cursor")
        try expectEqual(session.menuBarSource, .personal)
    }
}

actor ModeLog {
    private var personalModes: [FetchMode] = []
    private var workModes: [FetchMode] = []
    private var copilotModes: [FetchMode] = []

    func addPersonal(_ mode: FetchMode) { personalModes.append(mode) }
    func addWork(_ mode: FetchMode) { workModes.append(mode) }
    func addCopilot(_ mode: FetchMode) { copilotModes.append(mode) }
    func personal() -> [FetchMode] { personalModes }
    func work() -> [FetchMode] { workModes }
    func copilot() -> [FetchMode] { copilotModes }
    func reset() {
        personalModes = []
        workModes = []
        copilotModes = []
    }
    func snapshot() -> [FetchMode] { personalModes }
}

private func isolatedDefaults(_ name: String) -> UserDefaults {
    let suite = "model-usage.session-tests.\(name)"
    let defaults = UserDefaults(suiteName: suite)!
    defaults.removePersistentDomain(forName: suite)
    return defaults
}

enum PinnedMenuBarCases {
    static func providerSpecificWindows() throws {
        var json = try JSONSerialization.jsonObject(with: fixtureData("tray-happy")) as! [String: Any]
        let cases: [(MenuBarPin, String, Int)] = [
            (.antigravity, "gemini-5h", 71), (.antigravityWeekly, "gemini-weekly", 42),
            (.codexWeekly, "secondary", 80), (.claudeWeekly, "seven_day", 30),
            (.googleGPTWeekly, "3p-weekly", 20), (.cursorWeekly, "cursor-models", 85),
            (.googleGPT, "3p-5h", 63), (.cursor, "cursor-models", 85), (.cursorAPI, "api-models", 27),
        ]
        json["providers"] = ["codex", "claude", "antigravity", "cursor"].map { provider in
            ["id": provider, "displayName": provider, "available": true, "source": "local-cli",
             "lastUpdated": "2026-08-26T10:00:00.000Z",
             "limits": cases.filter { $0.0.providerID == provider }.map { pin, id, percent in
                 ["id": id, "name": pin.title, "remainingPercent": percent,
                  "valueLabel": "remaining", "resetsAt": pin == .antigravityWeekly ? "2026-09-02T10:00:00.000Z" : "2026-08-26T15:00:00.000Z"] as [String: Any]
             }] as [String: Any]
        }
        for (pin, _, percent) in cases {
            json["menuBarPins"] = [pin.rawValue]
            let value = try LoopbackClient.parsePersonal(JSONSerialization.data(withJSONObject: json), receivedAt: iso("2026-08-26T10:00:00.000Z"))
            try expectEqual(value.menuBarPins, [pin])
            let title = MenuBarTitle(pin: pin, personal: .current(value), work: .connecting, daily: .connecting, now: iso("2026-08-26T10:00:00.000Z"))
            try expect(title.title.contains("\(percent)%"), "must select the pool for \(pin)")
            try expect(title.tooltip.contains(pin.title), "must identify model and window")
            if pin == .antigravityWeekly { try expect(title.title.contains("7d 0h"), "Gemini uses weekly reset") }
        }
    }

    static func personalPinsKeepCountdown() throws {
        var json = try JSONSerialization.jsonObject(with: fixtureData("tray-happy")) as! [String: Any]
        json["menuBarPins"] = ["personal:codex", "work:cursor"]
        var providers = json["providers"] as! [[String: Any]]
        var limits = providers[0]["limits"] as! [[String: Any]]
        limits[0]["resetsAt"] = "2026-08-26T15:00:00.000Z"
        providers[0]["limits"] = limits
        json["providers"] = providers
        let value = try LoopbackClient.parsePersonal(JSONSerialization.data(withJSONObject: json), receivedAt: iso("2026-08-26T10:00:00.000Z"))
        try expectEqual(value.menuBarPins, [.codex, .workCursor])
        let title = MenuBarTitle(pin: .codex, personal: .current(value), work: .connecting, daily: .connecting, now: iso("2026-08-26T10:00:00.000Z"))
        try expect(title.title.contains("5h 0m"), "pin must retain a ticking reset countdown")
        try expect(title.tooltip.contains("Personal"), "tooltip identifies account context")
        let later = MenuBarTitle(pin: .codex, personal: .current(value), work: .connecting, daily: .connecting, now: iso("2026-08-26T10:01:00.000Z"))
        try expect(later.title.contains("4h 59m"), "countdown must tick without refetching")
        let work = MenuBarTitle(pin: .workCursor, personal: .current(value), work: .connecting, daily: .connecting, now: Date())
        try expectEqual(work.title, "—")
        try expect(work.tooltip.contains("Work"), "work failure must not show personal quota")
    }
}

@MainActor
enum TrayPinSelectionCases {
    static func savesAndUpdatesWithoutBrowser() async throws {
        actor Saved {
            var pins: [MenuBarPin] = []
            func write(_ value: [MenuBarPin]) { pins = value }
            func read() -> [MenuBarPin] { pins }
        }
        let saved = Saved()
        let value = try LoopbackClient.parsePersonal(try fixtureData("tray-happy"), receivedAt: Date())
        let session = Session(client: LoopbackClient(
            base: URL(string: "http://127.0.0.1:3999")!,
            personal: { _ in value }, work: { _ in throw FeedError.unreachable },
            savePins: { pins, _ in await saved.write(pins) }
        ), defaults: isolatedDefaults("tray-pins-save"))
        session.personal.load(.cached)
        try await waitUntil { session.personal.state.value != nil }
        session.setMenuBarPin(.workCursor, at: 1)
        try await waitUntil { !session.savingMenuBarPins }
        try expectEqual(await saved.read(), [.codex, .workCursor])
        try expectEqual(session.menuBarPins, [.codex, .workCursor])
        session.setMenuBarPin(nil, at: 1)
        try await waitUntil { !session.savingMenuBarPins }
        try expectEqual(await saved.read(), [.codex])
        try expectEqual(session.menuBarPins, [.codex])
        session.setMenuBarPin(.claude, at: 0)
        try await waitUntil { !session.savingMenuBarPins }
        try expectEqual(session.menuBarPins, [.claude])
    }

    static func upToFourStayContiguous() async throws {
        actor Saved {
            var pins: [[MenuBarPin]] = []
            func write(_ value: [MenuBarPin]) { pins.append(value) }
            func last() -> [MenuBarPin]? { pins.last }
        }
        let saved = Saved()
        let value = try LoopbackClient.parsePersonal(try fixtureData("tray-happy"), receivedAt: Date())
        let session = Session(client: LoopbackClient(
            base: URL(string: "http://127.0.0.1:3999")!,
            personal: { _ in value }, work: { _ in throw FeedError.unreachable },
            savePins: { pins, _ in await saved.write(pins) }
        ), defaults: isolatedDefaults("tray-pins-four"))
        session.personal.load(.cached)
        try await waitUntil { session.personal.state.value != nil }
        func set(_ pin: MenuBarPin?, _ index: Int) async throws {
            session.setMenuBarPin(pin, at: index)
            try await waitUntil { !session.savingMenuBarPins }
        }
        try await set(.claude, 1)
        try await set(.codexWeekly, 2)
        try await set(.antigravity, 3)
        try expectEqual(session.menuBarPins, [.codex, .claude, .codexWeekly, .antigravity])
        try expectEqual(await saved.last(), [.codex, .claude, .codexWeekly, .antigravity])
        try await set(.claudeWeekly, 4)
        try expectEqual(session.menuBarPins.count, 4)
        try await set(.codex, 3)
        try expectEqual(session.menuBarPins, [.codex, .claude, .codexWeekly, .antigravity])
        try await set(nil, 1)
        try expectEqual(session.menuBarPins, [.codex, .codexWeekly, .antigravity])
        try await set(.claudeWeekly, 0)
        try expectEqual(session.menuBarPins, [.claudeWeekly, .codexWeekly, .antigravity])
        try await set(nil, 2)
        try await set(nil, 1)
        try expectEqual(session.menuBarPins, [.claudeWeekly])
        try await set(.claude, 2)
        try expectEqual(session.menuBarPins, [.claudeWeekly])
        try await set(nil, 0)
        try expectEqual(session.menuBarPins, [.claudeWeekly])
    }

    static func failureKeepsExistingChoices() async throws {
        let session = Session(client: LoopbackClient(
            base: URL(string: "http://127.0.0.1:3999")!,
            personal: { _ in throw FeedError.unreachable }, work: { _ in throw FeedError.unreachable },
            savePins: { _, _ in throw FeedError.unreachable }
        ), defaults: isolatedDefaults("tray-pins-error"))
        session.setMenuBarPin(.claude, at: 0)
        try await waitUntil { !session.savingMenuBarPins }
        try expectEqual(session.menuBarPins, [.codex])
        try expect(session.menuBarPinsError != nil, "failed saves must explain how to retry")
    }
}
