import SwiftUI

public struct MenuBarTitle: Hashable {
    public let title: String
    public let tooltip: String
    public let tint: Percent?
    public let providerID: String?
    /// The narrow form used when 3–4 indicators share the menu bar: no " · " separator and the countdown cut
    /// to its largest unit ("82% 3h"). Defaults to `title`.
    public let compactTitle: String
    /// One entry per indicator, in pin order. A single reading is one line; `combined` fills this.
    public let lines: [String]

    /// Up to two rows per column, filled top-to-bottom then left-to-right: A,B | C,D.
    public static let rowsPerColumn = 2

    /// The menu-bar grid. 1–2 lines stack in one column; a 3rd/4th adds a second column to the right.
    public var columns: [[String]] {
        stride(from: 0, to: lines.count, by: Self.rowsPerColumn).map {
            Array(lines[$0 ..< min($0 + Self.rowsPerColumn, lines.count)])
        }
    }

    public init(_ state: FeedState<PersonalCapacity>) {
        switch state {
        case .connecting:
            title = "—"
            tooltip = "Connecting to 127.0.0.1:3999"
            tint = nil
            providerID = nil
        case .offline:
            title = "—"
            tooltip = "Model Usage is not reachable on 127.0.0.1:3999"
            tint = nil
            providerID = nil
        case .current(let value):
            (title, tooltip, tint) = Self.headlineText(value.headline, cached: false)
            providerID = value.selectedProviderID
        case .stale(let value, _):
            (title, tooltip, tint) = Self.headlineText(value.headline, cached: true)
            providerID = value.selectedProviderID
        }
        compactTitle = title
        lines = [title]
    }

    public init(work state: FeedState<WorkDailyValue>) {
        providerID = "cursor"
        tint = nil
        switch state {
        case .connecting:
            title = "—"
            tooltip = "Loading today's work value"
        case .offline(let error):
            title = "n/a"
            tooltip = error.userMessage
        case .current(let work):
            (title, tooltip) = Self.workDailyText(work, cached: false)
        case .stale(let work, _):
            (title, tooltip) = Self.workDailyText(work, cached: true)
        }
        compactTitle = title
        lines = [title]
    }

    public init(
        title: String,
        tooltip: String,
        tint: Percent? = nil,
        providerID: String? = nil,
        compactTitle: String? = nil,
        lines: [String]? = nil
    ) {
        self.title = title
        self.tooltip = tooltip
        self.tint = tint
        self.providerID = providerID
        self.compactTitle = compactTitle ?? title
        self.lines = lines ?? [title]
    }

    /// Merges the selected readings (at most `MenuBarPin.maximumCount`) into one status item. One reading is
    /// returned as-is; two keep the full text; three or four switch every line to its compact form.
    public static func combined(_ readings: [MenuBarTitle]) -> MenuBarTitle {
        guard readings.count > 1 else { return readings.first ?? MenuBarTitle(.connecting) }
        let shown = Array(readings.prefix(MenuBarPin.maximumCount))
        let compact = shown.count > rowsPerColumn
        let lines = shown.map { line(for: $0, compact: compact) }
        return MenuBarTitle(
            title: lines.joined(separator: "\n"),
            tooltip: shown.map(\.tooltip).joined(separator: "\n"),
            lines: lines
        )
    }

    private static func line(for reading: MenuBarTitle, compact: Bool) -> String {
        let text = compact ? reading.compactTitle : reading.title
        let provider: String
        switch reading.providerID {
        case "claude": provider = "Claude"
        case "codex": provider = "Codex"
        case "antigravity": provider = "Gemini"
        case "cursor": provider = "Cursor"
        case "muse": provider = "Muse"
        case "qwen": provider = "Qwen"
        default: provider = "AI"
        }
        if text.hasPrefix("W ") {
            return "W \(provider) \(text.dropFirst(2))"
        }
        let labelled = MenuBarPin.allCases.map(\.shortLabel).filter { !$0.isEmpty }
        if labelled.contains(where: { text.hasPrefix($0 + " ") }) { return text }
        return "\(provider) \(text)"
    }

    private static func headlineText(
        _ headline: Headline,
        cached: Bool
    ) -> (String, String, Percent?) {
        let cachedSuffix = cached ? " · cached" : ""
        switch headline {
        case let .capacity(provider, remaining, resetsIn):
            let reset = resetsIn.flatMap { $0.isEmpty ? nil : $0 }
            let title = reset.map { "\(remaining.value)% · \($0)" } ?? "\(remaining.value)%"
            let resetTip = reset.map { " · resets in \($0)" } ?? ""
            let tooltip = "\(provider) — \(remaining.value)% five-hour remaining\(resetTip)\(cachedSuffix)"
            return (title, tooltip, remaining)
        case let .unavailable(provider):
            return ("n/a", "\(provider) unavailable\(cachedSuffix)", nil)
        }
    }

    private static func workDailyText(
        _ work: WorkDailyValue,
        cached: Bool
    ) -> (String, String) {
        let cachedSuffix = cached ? " · cached" : ""
        return (work.apiValue.formatted, "Today's work API value · \(work.teamName)\(cachedSuffix)")
    }
}

public extension MenuBarTitle {
    init(pin: MenuBarPin, personal: FeedState<PersonalCapacity>, work: FeedState<WorkCapacity>, daily: FeedState<WorkDailyValue>, now: Date) {
        if pin == .workDaily {
            let value = MenuBarTitle(work: daily)
            self.init(title: "W " + value.title, tooltip: value.tooltip, providerID: value.providerID)
            return
        }
        let remaining: Percent?
        let resetsAt: Date?
        let fallbackReset: String?
        let updatedAt: Date?
        let failed: Bool
        if pin == .workCursor {
            remaining = work.value?.viewer?.bottleneckRemaining
            resetsAt = work.value?.resetsAt
            fallbackReset = nil
            updatedAt = work.value?.producedAt
            if case .stale = work { failed = true } else { failed = false }
        } else {
            let provider = personal.value?.providers.first { $0.id == pin.providerID }
            let gauge = pin.limitIDs.compactMap { id in provider?.limits.first { $0.id == id } }.first
            remaining = gauge?.remaining
            resetsAt = gauge?.resetsAt
            fallbackReset = gauge?.footnote.map { $0.replacingOccurrences(of: "Reset ", with: "") }
            updatedAt = provider?.lastUpdated
            if case .stale = personal { failed = true }
            else if let provider, case .connected = provider.status { failed = false }
            else { failed = true }
        }
        guard let remaining else {
            self.init(title: "—", tooltip: "\(pin.title) unavailable", providerID: pin.providerID)
            return
        }
        let reset = resetsAt.map { Self.countdown(to: $0, now: now) } ?? menuBarResetLabel(fallbackReset, providerID: pin.providerID)
        let stale = failed || updatedAt.map { now.timeIntervalSince($0) > 600 } == true
        let lead = (pin.shortLabel.isEmpty ? "" : pin.shortLabel + " ") + (pin.isWork ? "W " : "") + "\(remaining.value)%"
        let marker = stale ? " !" : ""
        self.init(
            title: lead + (reset.map { " · \($0)" } ?? "") + marker,
            tooltip: "\(pin.title) — \(remaining.value)% remaining" + (reset.map { " · resets in \($0)" } ?? " · reset time unavailable") + (stale ? " · outdated" : ""),
            tint: remaining,
            providerID: pin.providerID,
            compactTitle: lead + (reset.map { " " + Self.compactReset($0) } ?? "") + marker
        )
    }

    /// The largest unit of a countdown: "3h 12m" → "3h", "12d 3h" → "12d", "4d left" → "4d". Anything that does
    /// not start with a number and a d/h/m unit ("due", a server phrase) is kept whole.
    static func compactReset(_ reset: String) -> String {
        guard let first = reset.split(separator: " ").first,
              let unit = first.last, "dhm".contains(unit),
              first.dropLast().allSatisfy(\.isNumber), first.count > 1
        else { return reset }
        return String(first)
    }

    static func countdown(to reset: Date, now: Date) -> String {
        let minutes = max(0, Int(ceil(reset.timeIntervalSince(now) / 60)))
        if minutes == 0 { return "due" }
        if minutes >= 1440 { return "\(minutes / 1440)d \((minutes % 1440) / 60)h" }
        if minutes >= 60 { return "\(minutes / 60)h \(minutes % 60)m" }
        return "\(minutes)m"
    }
}
