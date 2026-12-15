import Darwin
import Foundation
import ModelUsageMenuCore

enum TestFailure: Error, CustomStringConvertible {
    case message(String)

    var description: String {
        switch self {
        case .message(let text): return text
        }
    }
}

func expect(_ condition: Bool, _ message: String, file: StaticString = #fileID, line: UInt = #line) throws {
    if !condition {
        throw TestFailure.message("\(file):\(line) \(message)")
    }
}

func expectEqual<T: Equatable>(
    _ lhs: T,
    _ rhs: T,
    file: StaticString = #fileID,
    line: UInt = #line
) throws {
    if lhs != rhs {
        throw TestFailure.message("\(file):\(line) \(String(describing: lhs)) != \(String(describing: rhs))")
    }
}

func fixtureData(_ name: String) throws -> Data {
    let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")
        ?? URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("Fixtures")
            .appendingPathComponent("\(name).json")
    let data = try Data(contentsOf: url)
    try expect(!data.isEmpty, "fixture \(name) was empty")
    return data
}

func iso(_ raw: String) -> Date {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.date(from: raw) ?? Date.distantPast
}

@MainActor
func waitUntil(_ predicate: @escaping () async -> Bool) async throws {
    for _ in 0 ..< 80 {
        if await predicate() { return }
        try await Task.sleep(nanoseconds: 10_000_000)
    }
    throw TestFailure.message("condition not met")
}

@main
enum ModelUsageMenuCoreTests {
    static func main() async {
        var failed = 0
        func run(_ name: String, _ body: () async throws -> Void) async {
            do {
                try await body()
                print("ok \(name)")
            } catch {
                failed += 1
                print("not ok \(name): \(error)")
            }
        }

        await run("tray happy path") { try LoopbackParsing.happyPath() }
        await run("cursor without five-hour") { try LoopbackParsing.cursorWithoutFiveHour() }
        await run("unsupported schema") { try LoopbackParsing.unsupportedSchema() }
        await run("transport errors") { try LoopbackParsing.transportErrors() }
        await run("work snapshot") { try LoopbackParsing.workSnapshot() }
        await run("copilot snapshot") { try LoopbackParsing.copilotSnapshot() }
        await run("work 500") { try LoopbackParsing.work500() }
        await run("fractional work cents") { try LoopbackParsing.fractionalApiCostCentsRoundToMoney() }
        await run("live loopback files") { try LoopbackParsing.liveLoopbackFilesIfPresent() }
        await run("malformed timestamp") { try LoopbackParsing.malformedTimestamp() }

        await run("feed stale keeps value") { try await FeedCases.staleKeepsValue() }
        await run("feed drops older producedAt") { try await FeedCases.dropsOlder() }
        await run("feed two lives do not overlap") { try await FeedCases.twoLivesDoNotOverlap() }
        await run("feed cached overlaps live") { try await FeedCases.cachedOverlapsLive() }

        await run("tray choices save automatically") { try await TrayPinSelectionCases.savesAndUpdatesWithoutBrowser() }
        await run("tray choices survive save failure") { try await TrayPinSelectionCases.failureKeepsExistingChoices() }
        await run("provider-specific menu bar windows") { try PinnedMenuBarCases.providerSpecificWindows() }
        await run("tray choices hold up to four") { try await TrayPinSelectionCases.upToFourStayContiguous() }
        await run("menu bar 1-2 indicators stack") { try MenuBarColumnCases.oneAndTwoStackInOneColumn() }
        await run("menu bar 3 indicators add a column") { try MenuBarColumnCases.threeAddsASecondCompactColumn() }
        await run("menu bar 4 indicators fill two columns") { try MenuBarColumnCases.fourFillsBothColumns() }
        await run("menu bar compact labels from pins") { try MenuBarColumnCases.compactLabelsComeFromPins() }
        await run("menu bar compact reset") { try MenuBarColumnCases.compactReset() }
        await run("pinned menu bar countdown") { try PinnedMenuBarCases.personalPinsKeepCountdown() }
        await run("menu bar connecting") { try MenuBarCases.connecting() }
        await run("menu bar offline") { try MenuBarCases.offline() }
        await run("menu bar capacity") { try MenuBarCases.capacity() }
        await run("menu bar unavailable") { try MenuBarCases.unavailable() }
        await run("menu bar stale tooltip") { try MenuBarCases.staleTooltip() }
        await run("menu bar work daily value") { try MenuBarCases.workDailyValue() }
        await run("capacity tint bands") { try MenuBarCases.capacityTintBands() }
        await run("menu bar ink parse") { try MenuBarCases.menuBarInkParse() }

        await run("provider rows full set") { try ProviderRowCases.fullSet() }
        await run("provider rows order independent") { try ProviderRowCases.orderIndependent() }
        await run("retired providers hidden") { try ProviderRowCases.retiredProvidersHidden() }
        await run("provider rows missing partner") { try ProviderRowCases.missingPartnerTakesFullRow() }
        await run("provider rows unknown id") { try ProviderRowCases.unknownIDAppendedFullWidth() }
        await run("provider rows empty") { try ProviderRowCases.emptyList() }
        await run("personal gauge layout") { try ProviderRowCases.personalGaugeLayout() }

        await run("provider icons") { try ProviderIconCases.providerIcons() }
        await run("provider icon tinting") { try ProviderIconCases.tinting() }

        await run("session scope round trip") { try SessionCases.scopeRoundTrip() }
        await run("session work tab persists") { try SessionCases.workTabDefaultsToMeAndPersists() }
        await run("session menu bar ink persists") { try SessionCases.menuBarInkDefaultsToAutomaticAndPersists() }
        await run("session menu bar source persists") { try SessionCases.menuBarSourceDefaultsToPersonalAndPersists() }
        await run("session popover loads both cached") { try await SessionCases.popoverDidOpenLoadsBothCached() }
        await run("session refresh is scope-aware") { try await SessionCases.refreshAndTimerArePersonalLiveUntilWorkIsVisible() }
        await run("copilot tab loads and refreshes copilot only") {
            try await CopilotSessionCases.copilotTabLoadsAndRefreshesOnlyCopilot()
        }
        await run("free tab refreshes catalog") { try await SessionCases.freeTabRefreshRequestsCatalog() }

        if failed > 0 {
            print("\(failed) failed")
            exit(1)
        }
        print("all tests passed")
    }
}
