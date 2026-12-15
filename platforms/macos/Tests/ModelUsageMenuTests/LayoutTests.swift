import Foundation
import ModelUsageMenuCore

enum ProviderRowCases {
    static func fullSet() throws {
        try expectEqual(
            providerRows(["codex", "claude", "antigravity", "cursor", "muse"]),
            [["codex", "claude"], ["cursor"], ["antigravity"]]
        )
        try expectEqual(
            providerRows(["codex", "claude", "antigravity", "cursor", "muse", "qwen"]),
            [["codex", "claude"], ["cursor"], ["antigravity"]]
        )
    }

    static func retiredProvidersHidden() throws {
        try expectEqual(
            providerRows(["qwen", "future", "muse", "antigravity", "codex"]),
            [["codex"], ["antigravity"], ["future"]]
        )
        try expectEqual(providerRows(["qwen", "claude"]), [["claude"]])
        try expectEqual(gaugeFill(providerID: "qwen"), .used)
        try expectEqual(gaugeFill(providerID: "antigravity"), .remaining)
    }

    static func orderIndependent() throws {
        try expectEqual(
            providerRows(["muse", "cursor", "antigravity", "claude", "codex"]),
            [["codex", "claude"], ["cursor"], ["antigravity"]]
        )
    }

    static func missingPartnerTakesFullRow() throws {
        try expectEqual(
            providerRows(["codex", "claude", "antigravity", "cursor"]),
            [["codex", "claude"], ["cursor"], ["antigravity"]]
        )
        try expectEqual(
            providerRows(["claude", "antigravity"]),
            [["claude"], ["antigravity"]]
        )
    }

    static func unknownIDAppendedFullWidth() throws {
        try expectEqual(
            providerRows(["codex", "claude", "antigravity", "cursor", "muse", "future"]),
            [["codex", "claude"], ["cursor"], ["antigravity"], ["future"]]
        )
    }

    static func emptyList() throws {
        try expectEqual(providerRows([]), [[String]]())
    }

    static func personalGaugeLayout() throws {
        try expectEqual(
            personalGaugeColumns(providerID: "antigravity", ids: ["3p-weekly", "gemini-weekly", "3p-5h", "gemini-5h", "gemini-argon-wtu-weekly", "future"]),
            [["gemini-argon-wtu-weekly", "gemini-5h", "gemini-weekly", "future"], ["3p-5h", "3p-weekly"]]
        )
        try expectEqual(personalGaugeColumns(providerID: "antigravity", ids: ["3p-weekly", "gemini-5h"]), [["gemini-5h"], ["3p-weekly"]])
        try expectEqual(personalGaugeColumns(providerID: "cursor", ids: ["cursor-models", "api-models", "other-models", "on-demand"]), [["cursor-models", "on-demand"]])
        try expectEqual(personalGaugeColumns(providerID: "claude", ids: ["api-models"]), [["api-models"]])
    }
}

enum MenuBarColumnCases {
    private static let readings = [
        MenuBarTitle(title: "82% · 3h 12m", tooltip: "Personal · Google Gemini · 5 hour", providerID: "antigravity", compactTitle: "82% 3h"),
        MenuBarTitle(title: "60% · 2h 5m", tooltip: "Personal · Claude · 5 hour", providerID: "claude", compactTitle: "60% 2h"),
        MenuBarTitle(title: "69% · 12d 3h !", tooltip: "Personal · Qwen · monthly", providerID: "qwen", compactTitle: "69% 12d !"),
        MenuBarTitle(title: "W 40% · 4d left", tooltip: "Work · Cursor quota", providerID: "cursor", compactTitle: "W 40% 4d"),
    ]

    static func oneAndTwoStackInOneColumn() throws {
        let one = MenuBarTitle.combined(Array(readings.prefix(1)))
        try expectEqual(one.columns, [["82% · 3h 12m"]])
        let two = MenuBarTitle.combined(Array(readings.prefix(2)))
        try expectEqual(two.columns, [["Gemini 82% · 3h 12m", "Claude 60% · 2h 5m"]])
        try expectEqual(two.title, "Gemini 82% · 3h 12m\nClaude 60% · 2h 5m")
    }

    static func threeAddsASecondCompactColumn() throws {
        let three = MenuBarTitle.combined(Array(readings.prefix(3)))
        try expectEqual(three.columns, [["Gemini 82% 3h", "Claude 60% 2h"], ["Qwen 69% 12d !"]])
        try expectEqual(three.tooltip.components(separatedBy: "\n").count, 3)
    }

    static func fourFillsBothColumns() throws {
        let four = MenuBarTitle.combined(readings)
        try expectEqual(four.columns, [["Gemini 82% 3h", "Claude 60% 2h"], ["Qwen 69% 12d !", "W Cursor 40% 4d"]])
        try expect(four.tooltip.contains("Work · Cursor quota"), "tooltip lists every indicator")
        try expectEqual(four.tooltip.components(separatedBy: "\n").count, 4)
        let five = MenuBarTitle.combined(readings + [readings[0]])
        try expectEqual(five.lines.count, MenuBarPin.maximumCount)
    }

    static func compactLabelsComeFromPins() throws {
        var json = try JSONSerialization.jsonObject(with: fixtureData("tray-happy")) as! [String: Any]
        json["menuBarPins"] = ["personal:codex", "personal:claude", "personal:antigravity-weekly", "personal:cursor"]
        let now = iso("2026-08-26T10:00:00.000Z")
        json["providers"] = [
            provider("codex", limit: "primary", remaining: 89, resetsAt: "2026-08-26T14:44:00.000Z"),
            provider("claude", limit: "five_hour", remaining: 60, resetsAt: "2026-08-26T12:05:00.000Z"),
            provider("antigravity", limit: "gemini-weekly", remaining: 69, resetsAt: "2026-09-07T10:00:00.000Z"),
            provider("cursor", limit: "cursor-models", remaining: 85, resetsAt: "2026-08-30T10:00:00.000Z"),
        ]
        let value = try LoopbackClient.parsePersonal(JSONSerialization.data(withJSONObject: json), receivedAt: now)
        let pins = try unwrap(value.menuBarPins)
        try expectEqual(pins, [.codex, .claude, .antigravityWeekly, .cursor])
        let titles = pins.map { MenuBarTitle(pin: $0, personal: .current(value), work: .connecting, daily: .connecting, now: now) }
        let combined = MenuBarTitle.combined(titles)
        try expectEqual(combined.columns, [
            ["Codex 89% 4h", "Claude 60% 2h"],
            ["Gemini 7d 69% 12d", "Grok 85% 4d"],
        ])
        let two = MenuBarTitle.combined(Array(titles.prefix(2)))
        try expectEqual(two.columns, [["Codex 89% · 4h 44m", "Claude 60% · 2h 5m"]])
    }

    static func compactReset() throws {
        try expectEqual(MenuBarTitle.compactReset("3h 12m"), "3h")
        try expectEqual(MenuBarTitle.compactReset("12d 3h"), "12d")
        try expectEqual(MenuBarTitle.compactReset("45m"), "45m")
        try expectEqual(MenuBarTitle.compactReset("4d left"), "4d")
        try expectEqual(MenuBarTitle.compactReset("due"), "due")
        try expectEqual(MenuBarTitle.compactReset("Tomorrow"), "Tomorrow")
    }
}

func unwrap<T>(_ value: T?, file: StaticString = #fileID, line: UInt = #line) throws -> T {
    guard let value else { throw TestFailure.message("\(file):\(line) unexpected nil") }
    return value
}

func provider(_ id: String, limit: String, remaining: Int, resetsAt: String) -> [String: Any] {
    ["id": id, "displayName": id.capitalized, "available": true, "source": "local-cli",
     "lastUpdated": "2026-08-26T10:00:00.000Z",
     "limits": [["id": limit, "name": "5 hour", "remainingPercent": remaining,
                 "valueLabel": "\(remaining)% remaining", "resetsAt": resetsAt] as [String: Any]]]
}
