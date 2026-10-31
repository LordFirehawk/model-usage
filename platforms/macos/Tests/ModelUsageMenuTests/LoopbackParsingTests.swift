import Foundation
import ModelUsageMenuCore

enum LoopbackParsing {
    private static let receivedAt = Date(timeIntervalSince1970: 1_777_000_000)

    static func happyPath() throws {
        let capacity = try LoopbackClient.parsePersonal(fixtureData("tray-happy"), receivedAt: receivedAt)
        try expectEqual(
            capacity.headline,
            .capacity(provider: "Codex", remaining: Percent(clamping: 89), resetsIn: "4h 44m")
        )
        try expectEqual(capacity.producedAt, iso("2026-08-26T10:00:00.000Z"))
        try expectEqual(capacity.selectedProviderID, "codex")
        try expectEqual(capacity.providers.count, 2)
        try expectEqual(capacity.providers[0].status, .connected)
        try expectEqual(capacity.providers[0].limits[0].remaining, Optional(Percent(clamping: 89)))
        try expectEqual(capacity.providers[0].limits[0].footnote, Optional("Reset 4h 44m"))
        try expectEqual(capacity.providers[1].status, .needsReauth)
        try expectEqual(capacity.ranking[0].score, Optional(Percent(clamping: 21)))
        try expectEqual(capacity.ranking[0].bottleneck, Optional("Weekly"))
        try expect(capacity.ranking[1].score == nil, "ranking 1 should be unavailable")
        try expectEqual(capacity.freeModels[0].displayName, "GLM 4.5")
    }

    static func cursorWithoutFiveHour() throws {
        let capacity = try LoopbackClient.parsePersonal(
            fixtureData("tray-cursor-no-five-hour"),
            receivedAt: receivedAt
        )
        try expectEqual(capacity.headline, .unavailable(provider: "Cursor"))
        guard let cursor = capacity.providers.first(where: { $0.id == "cursor" }) else {
            throw TestFailure.message("missing cursor provider")
        }
        try expectEqual(cursor.limits.count, 1)
        try expect(cursor.limits[0].remaining == nil, "cursor five-hour remaining should be nil")
        try expectEqual(cursor.limits[0].valueLabel, "$12.40 remaining")
    }

    static func unsupportedSchema() throws {
        let data = Data("{\"schemaVersion\":2,\"selectedProvider\":\"codex\",\"selectedProviderName\":\"Codex\",\"available\":false,\"selectedWindow\":null,\"refreshedAt\":\"2026-08-26T10:00:00Z\",\"providers\":[],\"ranking\":[],\"freeModels\":[]}".utf8)
        do {
            _ = try LoopbackClient.parsePersonal(data, receivedAt: receivedAt)
            throw TestFailure.message("expected unsupported schema")
        } catch let error as FeedError {
            try expectEqual(error, .unsupportedSchema(2))
        }
    }

    static func transportErrors() throws {
        try expectEqual(LoopbackClient.transportError(URLError(.timedOut)), .timedOut)
        try expectEqual(LoopbackClient.transportError(URLError(.cannotConnectToHost)), .unreachable)
        try expectEqual(LoopbackClient.transportError(URLError(.networkConnectionLost)), .unreachable)
    }

    static func workSnapshot() throws {
        let work = try LoopbackClient.parseWork(fixtureData("work-snapshot"), receivedAt: receivedAt)
        try expectEqual(work.teamName, "Acme Engineering")
        try expectEqual(work.periodLabel, "Aug 2026")
        try expectEqual(work.plan.remaining, Optional(Percent.fromUsed(24.68)))
        try expectEqual(work.plan.valueLabel, "$123.40 of $500.00")
        try expectEqual(work.pool.remaining, Optional(Percent(clamping: 75)))
        try expectEqual(work.hardLimit, Optional(Money(cents: 5000)))
        try expectEqual(work.viewer?.name, Optional("You"))
        try expectEqual(work.viewer?.email, Optional("you@acme.test"))
        try expectEqual(work.viewer?.isViewer, Optional(true))
        try expectEqual(work.viewer?.apiSpend, Optional(Money(cents: 400)))
        try expectEqual(work.viewer?.bottleneckRemaining, Optional(Percent(clamping: 90)))
        try expectEqual(work.members.count, 7)
        try expectEqual(work.members.first(where: { $0.id == 1 })?.isViewer, Optional(true))
        try expectEqual(work.viewerDailyUsage.map(\.events), [5, 7])
        try expectEqual(work.viewerDailyUsage.map(\.apiValue), [Money(cents: 150), Money(cents: 250)])
        try expectEqual(work.viewerModelUsage.map(\.modelID), ["claude-sonnet", "gpt-5"])
        try expectEqual(work.coverage, .partial(note: "Usage events may be delayed."))
        try expectEqual(work.producedAt, iso("2026-08-26T11:00:00.000Z"))
    }

    static func copilotSnapshot() throws {
        let copilot = try LoopbackClient.parseCopilot(fixtureData("copilot-snapshot"), receivedAt: receivedAt)
        try expectEqual(copilot.org, "Acme")
        try expectEqual(copilot.periodLabel, "Oct 2026")
        try expectEqual(copilot.creditsUsed, 30000)
        try expectEqual(copilot.creditsIncluded, 19000)
        try expectEqual(copilot.creditsBilled, 11000)
        try expectEqual(copilot.creditsValue, Money(cents: 30000))
        try expectEqual(copilot.creditsBilledValue, Money(cents: 11000))
        try expectEqual(copilot.seats, Money(cents: 9500))
        try expectEqual(copilot.monthTotal, Money(cents: 20500))
        try expectEqual(copilot.projectedTotal, Money(cents: 51235))
        try expectEqual(copilot.included.remaining, Optional(Percent(clamping: 63)))
        try expectEqual(copilot.viewerHasSeat, true)
        try expectEqual(copilot.viewerLastEditor, Optional("copilot-cli"))
        try expect(copilot.viewerLastActivity != nil, "seat activity should parse")
        try expectEqual(copilot.daily.map(\.credits), [1500, 2000])
        try expectEqual(copilot.sources.map(\.name), ["coeditor", ""])
        try expectEqual(copilot.producedAt, iso("2026-10-16T12:00:00.000Z"))
    }

    static func work500() throws {
        let error = LoopbackClient.parseServerError(status: 500, data: try fixtureData("work-500"))
        try expectEqual(error, .server(status: 500, message: "Set CURSOR_API_KEY to load team usage"))
        try expectEqual(error.userMessage, "Set CURSOR_API_KEY to load team usage")
    }

    static func fractionalApiCostCentsRoundToMoney() throws {
        let data = Data("""
        {"scannedAt":"2026-08-26T11:00:00.000Z","teamName":"Acme","viewer":{"userId":1},"period":{"label":"Aug"},"planUsage":{"totalSpendCents":1,"limitCents":2,"totalPercentUsed":10},"spendLimit":{"pooledLimitCents":10,"pooledUsedCents":1,"pooledRemainingCents":9,"limitType":"pooled"},"hardLimitUsd":null,"users":[{"userId":1,"name":"You","role":"member","apiCostCents":154104.08,"onDemandCostCents":12.6,"includedRemainingPercent":4,"apiRemainingPercent":0}],"note":"","eventsComplete":true}
        """.utf8)
        let work = try LoopbackClient.parseWork(data, receivedAt: receivedAt)
        try expectEqual(work.viewer?.onDemand, Optional(Money(cents: 13)))
        try expectEqual(work.viewer?.apiSpend, Optional(Money(cents: 154_104)))
        try expectEqual(work.viewer?.bottleneckRemaining, Optional(Percent(clamping: 0)))
        try expect(work.members.isEmpty, "a member without a billing tier should not appear as a seat")
    }

    static func liveLoopbackFilesIfPresent() throws {
        let tray = URL(fileURLWithPath: "/tmp/tray.json")
        if FileManager.default.fileExists(atPath: tray.path),
           let data = try? Data(contentsOf: tray),
           let capacity = try? LoopbackClient.parsePersonal(data, receivedAt: Date())
        {
            try expect(!capacity.providers.isEmpty, "live tray should have providers")
        }
        let workURL = URL(fileURLWithPath: "/tmp/work.json")
        if FileManager.default.fileExists(atPath: workURL.path),
           let data = try? Data(contentsOf: workURL),
           let work = try? LoopbackClient.parseWork(data, receivedAt: Date())
        {
            try expect(!work.teamName.isEmpty, "live work should have a team name")
        }
    }

    static func malformedTimestamp() throws {
        let data = Data("{\"schemaVersion\":1,\"selectedProvider\":\"codex\",\"selectedProviderName\":\"Codex\",\"available\":false,\"selectedWindow\":null,\"refreshedAt\":\"not-a-date\",\"providers\":[],\"ranking\":[],\"freeModels\":[]}".utf8)
        let capacity = try LoopbackClient.parsePersonal(data, receivedAt: receivedAt)
        try expectEqual(capacity.producedAt, receivedAt)
    }
}
