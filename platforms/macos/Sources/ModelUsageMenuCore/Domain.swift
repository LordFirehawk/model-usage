import Foundation

/// Display percent, already rounded and clamped to 0...100. Constructing one is the only place rounding happens
/// on the Mac; the server has already rounded tray limits, so this is idempotent for them and a display rule for
/// ranking scores and work meters.
public struct Percent: Hashable, Comparable, Sendable {
    public let value: Int

    public init(clamping raw: Double) {
        guard raw.isFinite else {
            value = 0
            return
        }
        value = min(100, max(0, Int(raw.rounded())))
    }

    /// Work plan usage is "% used". This is the only inversion into remaining.
    public static func fromUsed(_ used: Double) -> Percent {
        Percent(clamping: 100 - used)
    }

    public static func < (lhs: Percent, rhs: Percent) -> Bool { lhs.value < rhs.value }
}

/// Shared remaining-capacity bands for the menu-bar extra and the popover gauges.
public enum CapacityTint {
    public static func hex(for percent: Percent, lightBackground: Bool = false) -> String {
        switch percent.value {
        case 80...: return lightBackground ? "03658f" : "38bdf8"
        case 60 ..< 80: return lightBackground ? "006749" : "34d399"
        case 40 ..< 60: return lightBackground ? "785900" : "facc15"
        case 20 ..< 40: return lightBackground ? "9c4100" : "fb923c"
        default: return lightBackground ? "b61b41" : "fb7185"
        }
    }
}

/// One horizontal meter. Personal limits and work spend meters both render through this, so the rainbow bar,
/// its colour rule, and the "Reset …" footnote live in exactly one view.
public struct Gauge: Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    /// nil = no percentage known; the row shows `valueLabel` only and no bar (e.g. Cursor "$12.40 remaining").
    public let remaining: Percent?
    public let valueLabel: String
    public let footnote: String?
    public var resetsAt: Date? = nil
}

/// Anything a Feed can hold. `producedAt` is the server's own timestamp (tray `refreshedAt`, work `scannedAt`),
/// so two overlapping fetches resolve by data age, not arrival order.
public protocol Freshness {
    var producedAt: Date { get }
}

public enum Headline: Hashable, Sendable {
    case capacity(provider: String, remaining: Percent, resetsIn: String?)
    case unavailable(provider: String)
}

public enum ProviderStatus: Hashable, Sendable {
    case connected
    case unavailable(reason: String?)
    case needsReauth
}

public struct ManualResets: Hashable, Sendable {
    public let count: Int
    public let expiries: [Date]

    public func active(at now: Date) -> ManualResets? {
        let future = expiries.filter { $0 > now }.sorted()
        let remaining = count - (expiries.count - future.count)
        return remaining > 0 ? ManualResets(count: remaining, expiries: future) : nil
    }
}

public struct Provider: Hashable, Identifiable, Sendable {
    public let id: String
    public let displayName: String
    public let plan: String?
    public let status: ProviderStatus
    public let limits: [Gauge]
    public let lastUpdated: Date
    public var manualResets: ManualResets? = nil
    /// The server marks counts it derives from local logs rather than reads from the provider (Qwen credits).
    public var isEstimate = false
}

/// Ranking score may be weekly-bottleneck; it is not the menu-bar percent and never feeds Headline.
public struct Rank: Hashable, Identifiable, Sendable {
    public var id: String { provider }
    public let provider: String
    public let displayName: String
    public let score: Percent?
    public let bottleneck: String?
}

public struct FreeModel: Hashable, Identifiable, Sendable {
    public let id: String
    public let displayName: String
    public let note: String?
}

public struct PersonalCapacity: Hashable, Freshness, Sendable {
    public var menuBarPins: [MenuBarPin]? = nil
    public let selectedProviderID: String
    public let headline: Headline
    public let providers: [Provider]
    public let ranking: [Rank]
    public let freeModels: [FreeModel]
    public let producedAt: Date
}

public struct Money: Hashable, Sendable {
    public let cents: Int

    public init(cents: Int) {
        self.cents = cents
    }

    public init(dollars: Double) {
        cents = dollars.isFinite ? Int((dollars * 100).rounded()) : 0
    }

    public var formatted: String {
        String(format: "$%.2f", Double(cents) / 100)
    }
}

public struct MemberUsage: Hashable, Identifiable, Sendable {
    public let id: Int
    public let name: String
    public let email: String?
    public let role: String
    public let billingTier: String
    public let included: Gauge
    public let api: Gauge
    public let onDemand: Money
    public let apiSpend: Money
    public let isViewer: Bool

    /// Tightest of included vs API remaining. This is what tints Me in the header.
    public var bottleneckRemaining: Percent? {
        switch (included.remaining, api.remaining) {
        case let (included?, api?):
            return min(included, api)
        case let (included?, nil):
            return included
        case let (nil, api?):
            return api
        default:
            return nil
        }
    }
}

public struct ViewerDailyUsage: Hashable, Identifiable, Sendable {
    public var id: Date { date }
    public let date: Date
    public let events: Int
    public let apiValue: Money
    public let onDemand: Money
}

public struct ViewerModelUsage: Hashable, Identifiable, Sendable {
    public var id: String { modelID }
    public let modelID: String
    public let events: Int
    public let apiValue: Money
}

public enum TeamUsageMetric: String, CaseIterable, Hashable, Sendable {
    case included
    case api
    case onDemand
    case realWorld

    public var title: String {
        switch self {
        case .included: return "Included"
        case .api: return "API"
        case .onDemand: return "On-demand"
        case .realWorld: return "Real-world"
        }
    }
}

public enum Coverage: Hashable, Sendable {
    case complete
    case partial(note: String)
}

/// The compact scan. Deliberately not the whole CursorTeamSnapshot: no models table, no daily analytics.
public struct WorkCapacity: Hashable, Freshness, Sendable {
    public var resetsAt: Date? = nil
    public let teamName: String
    public let periodLabel: String
    public let plan: Gauge
    public let pool: Gauge
    public let hardLimit: Money?
    /// nil when viewer.userId is absent from `users` (admin viewing a team they don't consume from).
    public let viewer: MemberUsage?
    /// Every standard or premium seat. The view ranks this list by the selected usage metric.
    public let members: [MemberUsage]
    public let viewerDailyUsage: [ViewerDailyUsage]
    public let viewerModelUsage: [ViewerModelUsage]
    public let coverage: Coverage
    public let producedAt: Date
}

public struct WorkDailyValue: Hashable, Freshness, Sendable {
    public let date: Date
    public let teamName: String
    public let apiValue: Money
    public let events: Int
    public let producedAt: Date
}

public struct CopilotDay: Hashable, Identifiable, Sendable {
    public var id: Date { date }
    public let date: Date
    public let credits: Int
}

public struct CopilotSource: Hashable, Identifiable, Sendable {
    public var id: String { name }
    /// "" is usage GitHub does not tie to a repository (IDE, CLI, chat).
    public let name: String
    public let credits: Int
    public let value: Money
}

/// This month's organisation-wide Copilot AI credits and what they cost. Never feeds the menu-bar title.
public struct CopilotCapacity: Hashable, Freshness, Sendable {
    public let org: String
    public let periodLabel: String
    public let daysElapsed: Int
    public let daysInMonth: Int
    public let creditsUsed: Int
    public let creditsIncluded: Int
    public let creditsBilled: Int
    /// Every credit used at list price, whether or not the included pool covered it.
    public let creditsValue: Money
    public let creditsBilledValue: Money
    public let seats: Money
    public let monthTotal: Money
    public let projectedTotal: Money
    public let seatCount: Int
    public let activeSeatCount: Int
    /// Share of credits covered by the included pool, as a meter.
    public let included: Gauge
    public let viewerLogin: String
    public let viewerHasSeat: Bool
    public let viewerLastActivity: Date?
    public let viewerLastEditor: String?
    public let daily: [CopilotDay]
    public let sources: [CopilotSource]
    public let producedAt: Date
}

public enum PersonalTab: String, CaseIterable, Hashable, Sendable {
    case usage, best, free

    public var title: String {
        switch self {
        case .usage: return "Usage"
        case .best: return "Best"
        case .free: return "Free"
        }
    }
}

/// Team is the compact scan. Me is only the signed-in Cursor work member. Copilot is the GitHub org's spend.
public enum WorkTab: String, CaseIterable, Hashable, Sendable {
    case me, team, copilot

    public var title: String {
        switch self {
        case .me: return "Me"
        case .team: return "Team"
        case .copilot: return "Copilot"
        }
    }
}

/// Usage/Best/Free exist only under Personal. `returnTo` keeps the personal tab alive while in Work.
public enum Scope: Hashable, RawRepresentable, Sendable {
    case personal(PersonalTab)
    case work(returnTo: PersonalTab)

    public var personalTab: PersonalTab {
        switch self {
        case .personal(let tab), .work(returnTo: let tab):
            return tab
        }
    }

    public var isWork: Bool {
        if case .work = self { return true }
        return false
    }

    public var fullWindow: Destination {
        isWork ? .workCursor : .dashboard
    }

    public init?(rawValue: String) {
        let parts = rawValue.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2, let tab = PersonalTab(rawValue: String(parts[1])) else {
            return nil
        }
        switch parts[0] {
        case "personal":
            self = .personal(tab)
        case "work":
            self = .work(returnTo: tab)
        default:
            return nil
        }
    }

    public var rawValue: String {
        switch self {
        case .personal(let tab):
            return "personal.\(tab.rawValue)"
        case .work(returnTo: let tab):
            return "work.\(tab.rawValue)"
        }
    }
}

/// Every route the Mac app may open. Paths are owned by Loopback.swift; views never see URLs.
public enum Destination: Hashable, Sendable {
    case dashboard
    case workCursor
    case settings
    case piAgents
}

public enum FeedError: Error, Hashable, Sendable {
    case unreachable
    /// The server accepted the connection but did not answer in time (usually a long Cursor scan).
    case timedOut
    case server(status: Int, message: String)
    case unsupportedSchema(Int)
    case malformed(String)

    public var userMessage: String {
        switch self {
        case .unreachable:
            return "Start Model Usage on port 3999"
        case .timedOut:
            return "Model Usage is still syncing. Try again in a moment."
        case .server(_, let message):
            return message
        case .unsupportedSchema(let version):
            return "Unsupported tray schema \(version)"
        case .malformed(let detail):
            return detail
        }
    }
}

/// Colour of the percentage in the macOS status item. `automatic` is a template so it follows the wallpaper;
/// `custom` is an explicit sRGB hex the user picked because automatic still vanished on theirs.
public enum MenuBarInk: Hashable, Sendable {
    case automatic
    case custom(hex: String)

    public static func parse(_ raw: String?) -> MenuBarInk {
        guard let raw else { return .automatic }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed.lowercased() == "automatic" {
            return .automatic
        }
        guard let hex = normalizeMenuBarHex(trimmed) else { return .automatic }
        return .custom(hex: hex)
    }

    public var storedValue: String {
        switch self {
        case .automatic:
            return "automatic"
        case .custom(let hex):
            return hex
        }
    }
}

public enum MenuBarSource: String, CaseIterable, Hashable, Sendable {
    case personal
    case workDailyValue

    public var title: String {
        switch self {
        case .personal: return "Personal quota"
        case .workDailyValue: return "Today's work value"
        }
    }
}

func normalizeMenuBarHex(_ raw: String) -> String? {
    var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if value.hasPrefix("#") {
        value.removeFirst()
    }
    guard value.count == 3 || value.count == 6,
          value.allSatisfy(\.isHexDigit)
    else { return nil }
    if value.count == 3 {
        value = value.reduce(into: "") { partial, character in
            partial.append(character)
            partial.append(character)
        }
    }
    return value.uppercased()
}

func cursorDaysLeft(_ reset: String) -> String? {
    guard
        let opening = reset.lastIndex(of: "("),
        let closing = reset.lastIndex(of: ")"),
        opening < closing
    else { return nil }

    let value = String(reset[reset.index(after: opening)..<closing])
    return value.hasSuffix(" day left") || value.hasSuffix(" days left") ? value : nil
}

func compactDaysLeft(_ days: String) -> String {
    days.replacingOccurrences(of: " days left", with: "d left")
        .replacingOccurrences(of: " day left", with: "d left")
}

func menuBarResetLabel(_ reset: String?, providerID: String) -> String? {
    guard let reset, !reset.isEmpty else { return nil }
    if providerID == "cursor", let days = cursorDaysLeft(reset) {
        return compactDaysLeft(days)
    }
    return reset
}

func gaugeFootnote(_ reset: String?, providerID: String) -> String? {
    guard let reset, !reset.isEmpty else { return nil }
    if providerID == "cursor", let days = cursorDaysLeft(reset) {
        return days
    }
    return "Reset \(reset)"
}

public enum MenuBarPin: String, Codable, CaseIterable, Hashable, Sendable {
    case codex = "personal:codex"
    case codexWeekly = "personal:codex-weekly"
    case claude = "personal:claude"
    case claudeWeekly = "personal:claude-weekly"
    case antigravity = "personal:antigravity"
    case antigravityWeekly = "personal:antigravity-weekly"
    case googleGPT = "personal:antigravity-gpt"
    case googleGPTWeekly = "personal:antigravity-gpt-weekly"
    case cursorWeekly = "personal:cursor-weekly"
    case cursor = "personal:cursor"
    case cursorAPI = "personal:cursor-api"
    case workCursor = "work:cursor"
    case workDaily = "work:cursor-daily"

    public var providerID: String {
        switch self {
        case .codex, .codexWeekly: return "codex"
        case .claude, .claudeWeekly: return "claude"
        case .antigravity, .antigravityWeekly, .googleGPT, .googleGPTWeekly: return "antigravity"
        case .cursor, .cursorWeekly, .cursorAPI, .workCursor, .workDaily: return "cursor"
        }
    }

    /// The server accepts one to four distinct pins; 3–4 add a second menu-bar column.
    public static let maximumCount = 4

    public var limitIDs: [String] {
        switch self {
        case .codex: return ["primary"]
        case .codexWeekly: return ["secondary"]
        case .claude: return ["five_hour"]
        case .claudeWeekly: return ["seven_day"]
        case .antigravity: return ["gemini-5h"]
        case .antigravityWeekly: return ["gemini-weekly"]
        case .googleGPT: return ["3p-5h"]
        case .googleGPTWeekly: return ["3p-weekly"]
        case .cursorWeekly: return ["cursor-models"]
        case .cursor: return ["cursor-models"]
        case .cursorAPI: return ["api-models", "other-models"]
        case .workCursor, .workDaily: return []
        }
    }

    public var shortLabel: String {
        switch self {
        case .codexWeekly: return "Codex 7d"
        case .claudeWeekly: return "Claude 7d"
        case .antigravityWeekly: return "Gemini 7d"
        case .googleGPT: return "GPT/Claude"
        case .googleGPTWeekly: return "GPT/Claude 7d"
        case .cursorWeekly: return "Cursor 7d"
        case .cursor: return "Grok"
        case .cursorAPI: return "Grok API"
        default: return ""
        }
    }

    public var isWork: Bool { self == .workCursor || self == .workDaily }

    public var title: String {
        switch self {
        case .codex: return "Personal · Codex · 5 hour"
        case .codexWeekly: return "Personal · Codex · weekly"
        case .claude: return "Personal · Claude · 5 hour"
        case .claudeWeekly: return "Personal · Claude · weekly"
        case .antigravity: return "Personal · Gemini · 5 hour"
        case .antigravityWeekly: return "Personal · Gemini · weekly"
        case .googleGPT: return "Personal · Google GPT / Claude · 5 hour"
        case .googleGPTWeekly: return "Personal · Google GPT / Claude · weekly"
        case .cursorWeekly: return "Personal · Cursor · weekly"
        case .cursor: return "Personal · Grok · weekly"
        case .cursorAPI: return "Personal · Grok API · monthly"
        case .workCursor: return "Work · Cursor quota"
        case .workDaily: return "Work · Cursor — Spent today"
        }
    }
}
