import SwiftUI

public struct MenuBarTitle: Hashable {
    public let title: String
    public let tooltip: String
    public let tint: Percent?
    public let providerID: String?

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
    }

    public init(
        title: String,
        tooltip: String,
        tint: Percent? = nil,
        providerID: String? = nil
    ) {
        self.title = title
        self.tooltip = tooltip
        self.tint = tint
        self.providerID = providerID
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
