import Foundation

/// Thin HTTP + parse boundary. Personal and work are GETs. Provider preference is a PUT to `/api/tray`.
/// Wire types below are `private`; nothing outside this file spells a JSON key.
public struct LoopbackClient: Sendable {
    public let base: URL

    private let personalFetch: @Sendable (FetchMode) async throws -> PersonalCapacity
    private let workFetch: @Sendable (FetchMode) async throws -> WorkCapacity
    private let workDailyValueFetch: @Sendable (FetchMode) async throws -> WorkDailyValue
    private let pinsSave: (@Sendable ([MenuBarPin], String) async throws -> Void)?
    private let copilotFetch: @Sendable (FetchMode) async throws -> CopilotCapacity

    public init(base: URL) {
        self.base = base
        pinsSave = nil
        personalFetch = { mode in
            try await LoopbackClient.fetchPersonal(base: base, mode: mode)
        }
        workFetch = { mode in
            try await LoopbackClient.fetchWork(base: base, mode: mode)
        }
        workDailyValueFetch = { mode in
            try await LoopbackClient.fetchWorkDailyValue(base: base, mode: mode)
        }
        copilotFetch = { mode in
            try await LoopbackClient.fetchCopilot(base: base, mode: mode)
        }
    }

    public init(
        base: URL,
        personal: @escaping @Sendable (FetchMode) async throws -> PersonalCapacity,
        work: @escaping @Sendable (FetchMode) async throws -> WorkCapacity,
        workDailyValue: (@Sendable (FetchMode) async throws -> WorkDailyValue)? = nil,
        copilot: (@Sendable (FetchMode) async throws -> CopilotCapacity)? = nil,
        savePins: (@Sendable ([MenuBarPin], String) async throws -> Void)? = nil
    ) {
        self.base = base
        personalFetch = personal
        pinsSave = savePins
        workFetch = work
        copilotFetch = copilot ?? { _ in throw FeedError.unreachable }
        workDailyValueFetch = workDailyValue ?? { mode in
            let value = try await work(mode)
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let now = Date()
            let daily = value.viewerDailyUsage.first { calendar.isDate($0.date, inSameDayAs: now) }
            return WorkDailyValue(
                date: calendar.startOfDay(for: now),
                teamName: value.teamName,
                apiValue: daily?.apiValue ?? Money(cents: 0),
                events: daily?.events ?? 0,
                producedAt: value.producedAt
            )
        }
    }

    public func personal(_ mode: FetchMode) async throws -> PersonalCapacity {
        try await personalFetch(mode)
    }

    public func work(_ mode: FetchMode) async throws -> WorkCapacity {
        try await workFetch(mode)
    }

    public func workDailyValue(_ mode: FetchMode) async throws -> WorkDailyValue {
        try await workDailyValueFetch(mode)
    }

    public func copilot(_ mode: FetchMode) async throws -> CopilotCapacity {
        try await copilotFetch(mode)
    }

    public func selectProvider(_ providerID: String, menuBarPins: [MenuBarPin]? = nil) async throws {
        if let menuBarPins, let pinsSave {
            try await pinsSave(menuBarPins, providerID)
            return
        }
        var request = URLRequest(url: base.appendingPathComponent("api/tray"))
        request.httpMethod = "PUT"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 12
        request.httpBody = try JSONEncoder().encode(
            TrayPreferenceWire(mode: "fixed", provider: providerID, quotaWindow: "five-hour", menuBarPins: menuBarPins)
        )
        do {
            let (data, response) = try await Self.session.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                throw FeedError.malformed("Non-HTTP response")
            }
            guard (200 ..< 300).contains(http.statusCode) else {
                throw Self.parseServerError(status: http.statusCode, data: data)
            }
        } catch let error as FeedError {
            throw error
        } catch {
            throw Self.transportError(error)
        }
    }

    public func url(for destination: Destination) -> URL {
        let path: String
        switch destination {
        case .dashboard:
            path = "/"
        case .workCursor:
            path = "/work/cursor"
        case .settings:
            path = "/settings"
        case .piAgents:
            path = "/pi-agents"
        }
        return URL(string: path, relativeTo: base)?.absoluteURL ?? base
    }

    public static func parsePersonal(_ data: Data, receivedAt: Date) throws -> PersonalCapacity {
        let wire: TrayWire
        do {
            wire = try JSONDecoder().decode(TrayWire.self, from: data)
        } catch {
            throw FeedError.malformed(String(describing: error))
        }
        return try wire.toDomain(receivedAt: receivedAt)
    }

    public static func parseWork(_ data: Data, receivedAt: Date) throws -> WorkCapacity {
        let wire: CursorTeamWire
        do {
            wire = try JSONDecoder().decode(CursorTeamWire.self, from: data)
        } catch {
            throw FeedError.malformed(String(describing: error))
        }
        return try wire.toDomain(receivedAt: receivedAt)
    }

    public static func parseWorkDailyValue(_ data: Data, receivedAt: Date) throws -> WorkDailyValue {
        let wire: WorkDailyValueWire
        do {
            wire = try JSONDecoder().decode(WorkDailyValueWire.self, from: data)
        } catch {
            throw FeedError.malformed(String(describing: error))
        }
        guard let date = parseDay(wire.date) else {
            throw FeedError.malformed("Invalid work usage date")
        }
        return WorkDailyValue(
            date: date,
            teamName: wire.teamName,
            apiValue: Money(cents: Int(wire.apiCostCents.rounded())),
            events: wire.events,
            producedAt: parseTimestamp(wire.scannedAt, receivedAt: receivedAt)
        )
    }

    public static func parseCopilot(_ data: Data, receivedAt: Date) throws -> CopilotCapacity {
        let wire: CopilotWire
        do {
            wire = try JSONDecoder().decode(CopilotWire.self, from: data)
        } catch {
            throw FeedError.malformed(String(describing: error))
        }
        return wire.toDomain(receivedAt: receivedAt)
    }

    public static func parseServerError(status: Int, data: Data) -> FeedError {
        if let wire = try? JSONDecoder().decode(ServerErrorWire.self, from: data),
           !wire.error.isEmpty
        {
            return .server(status: status, message: wire.error)
        }
        return .server(status: status, message: HTTPURLResponse.localizedString(forStatusCode: status))
    }

    private static func fetchPersonal(base: URL, mode: FetchMode) async throws -> PersonalCapacity {
        var query: [URLQueryItem] = []
        if mode != .cached {
            query.append(URLQueryItem(name: "live", value: "1"))
        }
        if mode == .liveFreeModels {
            query.append(URLQueryItem(name: "refreshZen", value: "1"))
        }
        let (data, http) = try await get(
            base: base,
            path: "api/tray",
            query: query,
            timeout: timeout(mode)
        )
        guard (200 ..< 300).contains(http.statusCode) else {
            throw parseServerError(status: http.statusCode, data: data)
        }
        return try parsePersonal(data, receivedAt: Date())
    }

    private static func fetchWork(base: URL, mode: FetchMode) async throws -> WorkCapacity {
        var query: [URLQueryItem] = []
        if mode == .live {
            query.append(URLQueryItem(name: "force", value: "1"))
        }
        let (data, http) = try await get(
            base: base,
            path: "api/work/cursor",
            query: query,
            timeout: timeout(mode)
        )
        guard (200 ..< 300).contains(http.statusCode) else {
            throw parseServerError(status: http.statusCode, data: data)
        }
        return try parseWork(data, receivedAt: Date())
    }

    private static func fetchWorkDailyValue(base: URL, mode: FetchMode) async throws -> WorkDailyValue {
        let query = mode == .live ? [URLQueryItem(name: "force", value: "1")] : []
        let (data, http) = try await get(
            base: base,
            path: "api/work/cursor/today",
            query: query,
            timeout: timeout(mode)
        )
        guard (200 ..< 300).contains(http.statusCode) else {
            throw parseServerError(status: http.statusCode, data: data)
        }
        return try parseWorkDailyValue(data, receivedAt: Date())
    }

    private static func fetchCopilot(base: URL, mode: FetchMode) async throws -> CopilotCapacity {
        let query = mode == .live ? [URLQueryItem(name: "force", value: "1")] : []
        let (data, http) = try await get(
            base: base,
            path: "api/work/copilot",
            query: query,
            timeout: timeout(mode)
        )
        guard (200 ..< 300).contains(http.statusCode) else {
            throw parseServerError(status: http.statusCode, data: data)
        }
        return try parseCopilot(data, receivedAt: Date())
    }

    private static func timeout(_ mode: FetchMode) -> TimeInterval {
        mode == .cached ? 12 : 95
    }

    private static func get(
        base: URL,
        path: String,
        query: [URLQueryItem],
        timeout: TimeInterval
    ) async throws -> (Data, HTTPURLResponse) {
        var components = URLComponents(url: base.appendingPathComponent(path), resolvingAgainstBaseURL: false)
        if !query.isEmpty {
            components?.queryItems = query
        }
        guard let url = components?.url else {
            throw FeedError.malformed("Invalid loopback URL")
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = timeout
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                throw FeedError.malformed("Non-HTTP response")
            }
            return (data, http)
        } catch let error as FeedError {
            throw error
        } catch {
            throw transportError(error)
        }
    }

    /// Only a timeout means "reached but slow"; everything else (refused, reset, no host) is "not running".
    public static func transportError(_ error: Error) -> FeedError {
        if let urlError = error as? URLError, urlError.code == .timedOut {
            return .timedOut
        }
        return .unreachable
    }

    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 95
        configuration.timeoutIntervalForResource = 95
        return URLSession(configuration: configuration)
    }()
}

private struct TrayWire: Decodable {
    let schemaVersion: Int
    /// Raw strings, so a pin this build does not know yet is dropped instead of failing the whole payload.
    let menuBarPins: [String]?
    let selectedProvider: String
    let selectedProviderName: String
    let available: Bool
    let selectedWindow: Window?
    let refreshedAt: String
    let providers: [ProviderWire]
    let ranking: [RankingWire]
    let freeModels: [FreeModelWire]

    struct Window: Decodable {
        let remainingPercent: Double
        let resetDescription: String?
        let resetsAt: String?
    }

    struct LimitWire: Decodable {
        let id: String
        let name: String
        let remainingPercent: Double?
        let valueLabel: String
        let resetDescription: String?
        let resetsAt: String?
    }

    struct ProviderWire: Decodable {
        struct ResetWire: Decodable {
            let count: Int
            let expiries: [String]
        }
        let manualResets: ResetWire?
        let id: String
        let displayName: String
        let plan: String?
        let available: Bool
        let error: String?
        let needsReauth: Bool?
        let source: String?
        let lastUpdated: String
        let limits: [LimitWire]
    }

    struct RankingWire: Decodable {
        let provider: String
        let displayName: String
        let score: Double
        let bottleneckLimitName: String?
        let available: Bool
    }

    struct FreeModelWire: Decodable {
        let id: String
        let displayName: String
        let note: String?
    }

    func toDomain(receivedAt: Date) throws -> PersonalCapacity {
        guard schemaVersion == 1 else {
            throw FeedError.unsupportedSchema(schemaVersion)
        }
        let headline: Headline
        if available, let window = selectedWindow {
            headline = .capacity(
                provider: selectedProviderName,
                remaining: Percent(clamping: window.remainingPercent),
                resetsIn: menuBarResetLabel(window.resetDescription, providerID: selectedProvider)
            )
        } else {
            headline = .unavailable(provider: selectedProviderName)
        }
        let knownPins = menuBarPins.map { raw in
            var seen = Set<MenuBarPin>()
            return raw.compactMap(MenuBarPin.init(rawValue:)).filter { seen.insert($0).inserted }
        }
        return PersonalCapacity(
            menuBarPins: knownPins.flatMap { $0.isEmpty ? nil : Array($0.prefix(MenuBarPin.maximumCount)) },
            selectedProviderID: selectedProvider,
            headline: headline,
            providers: providers.map { $0.toDomain(receivedAt: receivedAt) },
            ranking: ranking.map { $0.toDomain() },
            freeModels: freeModels.map {
                FreeModel(id: $0.id, displayName: $0.displayName, note: $0.note)
            },
            producedAt: parseTimestamp(refreshedAt, receivedAt: receivedAt)
        )
    }
}

private extension TrayWire.ProviderWire {
    func toDomain(receivedAt: Date) -> Provider {
        let status: ProviderStatus
        if needsReauth == true {
            status = .needsReauth
        } else if available && error == nil {
            status = .connected
        } else {
            status = .unavailable(reason: error)
        }
        return Provider(
            id: id,
            displayName: displayName,
            plan: plan,
            status: status,
            limits: limits.map { limit in
                Gauge(
                    id: limit.id,
                    name: limit.name,
                    remaining: limit.remainingPercent.map(Percent.init(clamping:)),
                    valueLabel: limit.valueLabel,
                    footnote: gaugeFootnote(limit.resetDescription, providerID: id),
                    resetsAt: limit.resetsAt.flatMap(parseReset)
                )
            },
            lastUpdated: parseTimestamp(lastUpdated, receivedAt: receivedAt),
            manualResets: manualResets.map { ManualResets(count: $0.count, expiries: $0.expiries.compactMap(parseReset)) },
            isEstimate: source == "estimated"
        )
    }
}

private extension TrayWire.RankingWire {
    func toDomain() -> Rank {
        Rank(
            provider: provider,
            displayName: displayName,
            score: available ? Percent(clamping: score) : nil,
            bottleneck: bottleneckLimitName
        )
    }
}

private struct CursorTeamWire: Decodable {
    let scannedAt: String
    let teamName: String
    let viewer: Viewer
    let period: Period
    let planUsage: PlanUsage
    let spendLimit: SpendLimit
    let hardLimitUsd: Double?
    let users: [UserWire]
    let viewerAnalytics: ViewerAnalytics?
    let note: String
    let eventsComplete: Bool

    struct Viewer: Decodable {
        let userId: Int
        let email: String?
        let name: String?
    }

    struct Period: Decodable {
        let label: String
        let end: String?
    }

    struct PlanUsage: Decodable {
        let totalSpendCents: Int
        let limitCents: Int
        let totalPercentUsed: Double
        let displayMessage: String?
    }

    struct SpendLimit: Decodable {
        let pooledLimitCents: Int
        let pooledUsedCents: Int
        let pooledRemainingCents: Int
        let limitType: String
    }

    struct UserWire: Decodable {
        let userId: Int
        let name: String
        let email: String?
        let role: String
        let billingTier: String?
        /// Cursor sometimes emits fractional cents; Money stores the rounded Int.
        let apiCostCents: Double
        let onDemandCostCents: Double
        let includedRemainingPercent: Double
        let apiRemainingPercent: Double
    }

    struct ViewerAnalytics: Decodable {
        let daily: [Daily]
        let models: [Model]

        struct Daily: Decodable {
            let date: String
            let events: Int
            let apiCostCents: Double
            let onDemandCostCents: Double
        }

        struct Model: Decodable {
            let modelId: String
            let events: Int
            let apiCostCents: Double
        }
    }

    func toDomain(receivedAt: Date) throws -> WorkCapacity {
        let viewerId = viewer.userId
        let viewerEmail = nonempty(viewer.email)
        let viewerMember = users.first { $0.userId == viewerId }.map {
            $0.toMember(isViewer: true, fallbackEmail: viewerEmail)
        }
        let members: [MemberUsage] = users.compactMap { user in
            guard nonempty(user.billingTier) != nil else { return nil }
            return user.toMember(
                isViewer: user.userId == viewerId,
                fallbackEmail: user.userId == viewerId ? viewerEmail : nil
            )
        }
        let planRemaining = Percent.fromUsed(planUsage.totalPercentUsed)
        let poolRemaining: Percent?
        if spendLimit.pooledLimitCents > 0 {
            let fraction = Double(spendLimit.pooledRemainingCents) / Double(spendLimit.pooledLimitCents) * 100
            poolRemaining = Percent(clamping: fraction)
        } else {
            poolRemaining = nil
        }
        let hardLimit: Money?
        if let usd = hardLimitUsd, usd.isFinite {
            hardLimit = Money(cents: Int((usd * 100).rounded()))
        } else {
            hardLimit = nil
        }
        return WorkCapacity(
            resetsAt: period.end.flatMap(parseReset),
            teamName: teamName,
            periodLabel: period.label,
            plan: Gauge(
                id: "plan",
                name: "Plan",
                remaining: planRemaining,
                valueLabel: "\(Money(cents: planUsage.totalSpendCents).formatted) of \(Money(cents: planUsage.limitCents).formatted)",
                footnote: planUsage.displayMessage
            ),
            pool: Gauge(
                id: "pool",
                name: "Pool",
                remaining: poolRemaining,
                valueLabel: "\(Money(cents: spendLimit.pooledRemainingCents).formatted) remaining of \(Money(cents: spendLimit.pooledLimitCents).formatted)",
                footnote: spendLimit.limitType.isEmpty ? nil : spendLimit.limitType
            ),
            hardLimit: hardLimit,
            viewer: viewerMember,
            members: members,
            viewerDailyUsage: viewerAnalytics?.daily.compactMap { row in
                guard let date = parseDay(row.date) else { return nil }
                return ViewerDailyUsage(
                    date: date,
                    events: row.events,
                    apiValue: Money(cents: Int(row.apiCostCents.rounded())),
                    onDemand: Money(cents: Int(row.onDemandCostCents.rounded()))
                )
            } ?? [],
            viewerModelUsage: viewerAnalytics?.models.map { row in
                ViewerModelUsage(
                    modelID: row.modelId,
                    events: row.events,
                    apiValue: Money(cents: Int(row.apiCostCents.rounded()))
                )
            } ?? [],
            coverage: eventsComplete ? .complete : .partial(note: note),
            producedAt: parseTimestamp(scannedAt, receivedAt: receivedAt)
        )
    }
}

private struct WorkDailyValueWire: Decodable {
    let scannedAt: String
    let date: String
    let teamName: String
    let events: Int
    let apiCostCents: Double
}

private struct CopilotWire: Decodable {
    let scannedAt: String
    let org: String
    let viewer: Viewer
    let period: Period
    let seats: Seats
    let credits: Credits
    let spend: Spend
    let daily: [Day]
    let sources: [Source]

    struct Viewer: Decodable {
        let login: String
        let seat: Seat?

        struct Seat: Decodable {
            let lastActivityAt: String?
            let lastActivityEditor: String?
        }
    }

    struct Period: Decodable {
        let label: String
        let daysElapsed: Int
        let daysInMonth: Int
    }

    struct Seats: Decodable {
        let total: Int
        let activeThisCycle: Int
    }

    struct Credits: Decodable {
        let used: Double
        let included: Double
        let billed: Double
    }

    struct Spend: Decodable {
        let seatsUsd: Double
        let creditsValueUsd: Double
        let creditsBilledUsd: Double
        let netUsd: Double
        let projectedNetUsd: Double
    }

    struct Day: Decodable {
        let date: String
        let credits: Double
    }

    struct Source: Decodable {
        let repository: String
        let credits: Double
        let grossUsd: Double
    }

    func toDomain(receivedAt: Date) -> CopilotCapacity {
        let coveredPercent = credits.used > 0 ? credits.included / credits.used * 100 : 100
        let covered = Percent(clamping: coveredPercent)
        return CopilotCapacity(
            org: org,
            periodLabel: period.label,
            daysElapsed: period.daysElapsed,
            daysInMonth: period.daysInMonth,
            creditsUsed: Int(credits.used.rounded()),
            creditsIncluded: Int(credits.included.rounded()),
            creditsBilled: Int(credits.billed.rounded()),
            creditsValue: Money(dollars: spend.creditsValueUsd),
            creditsBilledValue: Money(dollars: spend.creditsBilledUsd),
            seats: Money(dollars: spend.seatsUsd),
            monthTotal: Money(dollars: spend.netUsd),
            projectedTotal: Money(dollars: spend.projectedNetUsd),
            seatCount: seats.total,
            activeSeatCount: seats.activeThisCycle,
            included: Gauge(
                id: "copilot-included",
                name: "Covered by included credits",
                remaining: covered,
                valueLabel: "\(covered.value)%",
                footnote: nil
            ),
            viewerLogin: viewer.login,
            viewerHasSeat: viewer.seat != nil,
            viewerLastActivity: viewer.seat?.lastActivityAt.flatMap { raw in
                let date = parseTimestamp(raw, receivedAt: .distantPast)
                return date == .distantPast ? nil : date
            },
            viewerLastEditor: viewer.seat?.lastActivityEditor.flatMap(nonempty),
            daily: daily.compactMap { row in
                guard let date = parseDay(row.date) else { return nil }
                return CopilotDay(date: date, credits: Int(row.credits.rounded()))
            },
            sources: sources.map {
                CopilotSource(
                    name: $0.repository,
                    credits: Int($0.credits.rounded()),
                    value: Money(dollars: $0.grossUsd)
                )
            },
            producedAt: parseTimestamp(scannedAt, receivedAt: receivedAt)
        )
    }
}

private extension CursorTeamWire.UserWire {
    func toMember(isViewer: Bool, fallbackEmail: String?) -> MemberUsage {
        let includedRemaining = Percent(clamping: includedRemainingPercent)
        let apiRemaining = Percent(clamping: apiRemainingPercent)
        return MemberUsage(
            id: userId,
            name: name,
            email: nonempty(email) ?? fallbackEmail,
            role: role,
            billingTier: billingTier ?? "",
            included: Gauge(
                id: "included-\(userId)",
                name: "Included",
                remaining: includedRemaining,
                valueLabel: "\(includedRemaining.value)%",
                footnote: nil
            ),
            api: Gauge(
                id: "api-\(userId)",
                name: "API / External",
                remaining: apiRemaining,
                valueLabel: "\(apiRemaining.value)%",
                footnote: nil
            ),
            onDemand: Money(cents: Int(onDemandCostCents.rounded())),
            apiSpend: Money(cents: Int(apiCostCents.rounded())),
            isViewer: isViewer
        )
    }
}

private func nonempty(_ raw: String?) -> String? {
    guard let raw, !raw.isEmpty else { return nil }
    return raw
}

private struct TrayPreferenceWire: Encodable {
    let mode: String
    let provider: String
    let quotaWindow: String
    var menuBarPins: [MenuBarPin]? = nil
}

private struct ServerErrorWire: Decodable {
    let error: String
}

/// Malformed timestamps fall back to receipt time so freshness ordering still works.
private func parseTimestamp(_ raw: String, receivedAt: Date) -> Date {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = fractional.date(from: raw) {
        return date
    }
    let basic = ISO8601DateFormatter()
    basic.formatOptions = [.withInternetDateTime]
    return basic.date(from: raw) ?? receivedAt
}

private func parseDay(_ raw: String) -> Date? {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withFullDate]
    return formatter.date(from: raw)
}

private func parseReset(_ raw: String) -> Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let value = fractional.date(from: raw) { return value }
    return ISO8601DateFormatter().date(from: raw)
}
