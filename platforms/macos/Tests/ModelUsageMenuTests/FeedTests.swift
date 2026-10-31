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
