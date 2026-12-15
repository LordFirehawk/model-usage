import AppKit
import Combine
import Foundation

/// `.cached` is the cheap read used when the popover opens; live modes re-collect on the server
/// (tray `?live=1`, work `?force=1`) and may take up to 90 s.
public enum FetchMode: Hashable, Sendable {
    case cached, live, liveFreeModels
}

/// Exactly the situations a view renders. No optionals: "has data?" and "last attempt failed?" are the cases.
public enum FeedState<Value: Freshness & Hashable>: Hashable {
    case connecting
    case offline(FeedError)
    case current(Value)
    case stale(Value, FeedError)

    public var value: Value? {
        switch self {
        case .connecting, .offline:
            return nil
        case .current(let value):
            return value
        case .stale(let value, _):
            return value
        }
    }
}

/// In-flight is per FetchMode so a cached popover peek may overlap a live sync, and two lives cannot.
@MainActor
public final class Feed<Value: Freshness & Hashable>: ObservableObject {
    @Published public private(set) var state: FeedState<Value> = .connecting
    @Published public private(set) var inFlight: Set<FetchMode> = []

    public var isBusy: Bool { !inFlight.isEmpty }

    private let fetch: @Sendable (FetchMode) async throws -> Value

    public init(fetch: @escaping @Sendable (FetchMode) async throws -> Value) {
        self.fetch = fetch
    }

    /// Idempotent: calling twice with the same mode while in flight is a no-op.
    public func load(_ mode: FetchMode) {
        guard inFlight.insert(mode).inserted else { return }
        Task { @MainActor in
            defer { inFlight.remove(mode) }
            do {
                let value = try await fetch(mode)
                apply(value)
            } catch let error as FeedError {
                fail(error)
            } catch {
                fail(.malformed(error.localizedDescription))
            }
        }
    }

    private func apply(_ value: Value) {
        if let current = state.value, current.producedAt > value.producedAt {
            return
        }
        state = .current(value)
    }

    private func fail(_ error: FeedError) {
        if let current = state.value {
            state = .stale(current, error)
        } else {
            state = .offline(error)
        }
    }
}

/// The one object the UI and the status item talk to. Owns both feeds, the scope, background sync, and the
/// mapping from scope to what a refresh means. Views call four methods and read two feeds.
@MainActor
public final class Session: ObservableObject {
    public let personal: Feed<PersonalCapacity>
    public let work: Feed<WorkCapacity>
    public let workDailyValue: Feed<WorkDailyValue>
    public let copilot: Feed<CopilotCapacity>

    @Published public var scope: Scope {
        didSet {
            defaults.set(scope.rawValue, forKey: Self.scopeDefaultsKey)
            if scope.isWork {
                loadVisibleWorkFeed(.cached)
            }
        }
    }

    @Published public var workTab: WorkTab {
        didSet {
            defaults.set(workTab.rawValue, forKey: Self.workTabDefaultsKey)
            if scope.isWork {
                loadVisibleWorkFeed(.cached)
            }
        }
    }

    @Published public var menuBarInk: MenuBarInk {
        didSet {
            defaults.set(menuBarInk.storedValue, forKey: Self.menuBarInkDefaultsKey)
        }
    }

    /// Draws a translucent pill behind the menu-bar text so it stays readable on busy wallpapers.
    @Published public var menuBarBackdrop: Bool {
        didSet {
            defaults.set(menuBarBackdrop, forKey: Self.menuBarBackdropDefaultsKey)
        }
    }

    @Published public var menuBarSource: MenuBarSource {
        didSet {
            defaults.set(menuBarSource.rawValue, forKey: Self.menuBarSourceDefaultsKey)
            loadMenuBarSource()
        }
    }

    @Published public private(set) var pendingMenuBarPins: [MenuBarPin]?
    @Published public private(set) var savingMenuBarPins = false
    @Published public private(set) var menuBarPinsError: String?

    public var menuBarPins: [MenuBarPin] {
        if let pins = pendingMenuBarPins ?? personal.state.value?.menuBarPins { return pins }
        if menuBarSource == .workDailyValue { return [.workDaily] }
        return [MenuBarPin(rawValue: "personal:" + (personal.state.value?.selectedProviderID ?? "codex")) ?? .codex]
    }

    @Published public var showsSettings = false
    @Published public private(set) var now = Date()

    @Published public private(set) var selectingProviderID: String?
    @Published public private(set) var selectionError: String?

    public var visibleFeedIsBusy: Bool {
        guard scope.isWork else { return personal.isBusy }
        return workTab == .copilot ? copilot.isBusy : work.isBusy
    }

    private let client: LoopbackClient
    private let defaults: UserDefaults
    private var timer: Timer?
    private var cancellables = Set<AnyCancellable>()

    private static let scopeDefaultsKey = "modelUsage.scope"
    private static let workTabDefaultsKey = "modelUsage.workTab"
    private static let menuBarInkDefaultsKey = "modelUsage.menuBarInk"
    private static let menuBarBackdropDefaultsKey = "modelUsage.menuBarBackdrop"
    private static let menuBarSourceDefaultsKey = "modelUsage.menuBarSource"

    public init(client: LoopbackClient, defaults: UserDefaults = .standard) {
        self.client = client
        self.defaults = defaults
        let personalClient = client
        let workClient = client
        let workDailyValueClient = client
        let copilotClient = client
        personal = Feed { mode in
            try await personalClient.personal(mode)
        }
        work = Feed { mode in
            try await workClient.work(mode)
        }
        workDailyValue = Feed { mode in
            try await workDailyValueClient.workDailyValue(mode)
        }
        copilot = Feed { mode in
            try await copilotClient.copilot(mode)
        }
        if let raw = defaults.string(forKey: Self.scopeDefaultsKey), let saved = Scope(rawValue: raw) {
            scope = saved
        } else {
            scope = .personal(.usage)
        }
        if let raw = defaults.string(forKey: Self.workTabDefaultsKey), let saved = WorkTab(rawValue: raw) {
            workTab = saved
        } else {
            workTab = .me
        }
        menuBarInk = MenuBarInk.parse(defaults.string(forKey: Self.menuBarInkDefaultsKey))
        menuBarBackdrop = defaults.object(forKey: Self.menuBarBackdropDefaultsKey) as? Bool ?? true
        menuBarSource = defaults.string(forKey: Self.menuBarSourceDefaultsKey)
            .flatMap(MenuBarSource.init(rawValue:)) ?? .personal
        personal.$state.sink { [weak self] state in
            guard let self, let pending = self.pendingMenuBarPins,
                  state.value?.menuBarPins == pending else { return }
            Task { @MainActor in
                if self.pendingMenuBarPins == pending && self.personal.state.value?.menuBarPins == pending {
                    self.pendingMenuBarPins = nil
                }
            }
        }.store(in: &cancellables)
        personal.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &cancellables)
        work.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &cancellables)
        workDailyValue.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &cancellables)
        copilot.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &cancellables)
    }

    /// Refresh the selected menu-bar source every 30 s. Work uses the server's cache, which limits expensive
    /// Cursor event scans while still updating automatically when that cache expires.
    public func startBackgroundSync() {
        loadMenuBarSource()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.now = Date()
                self?.loadMenuBarSource()
            }
        }
    }

    public func stopBackgroundSync() {
        timer?.invalidate()
        timer = nil
    }

    /// Always peek both feeds so the first Work switch is a cached read, not a spinner. Copilot is only
    /// peeked while its tab is showing, so a Cursor-only machine never calls GitHub.
    public func popoverDidOpen() {
        personal.load(.cached)
        work.load(.cached)
        if scope.isWork, workTab == .copilot {
            copilot.load(.cached)
        }
    }

    /// Scope-aware: Free also refreshes the OpenCode catalog; other Personal tabs refresh providers.
    public func refresh() {
        if scope.isWork {
            loadVisibleWorkFeed(.live)
        } else {
            personal.load(scope.personalTab == .free ? .liveFreeModels : .live)
        }
    }

    public func selectProvider(_ providerID: String) {
        guard selectingProviderID == nil else { return }
        if personal.state.value?.selectedProviderID == providerID { return }
        selectingProviderID = providerID
        selectionError = nil
        Task { @MainActor in
            defer { selectingProviderID = nil }
            do {
                try await client.selectProvider(providerID)
                personal.load(.cached)
            } catch {
                selectionError = "Could not change the menu bar provider."
            }
        }
    }

    /// Slot 0 is required; slots 1–3 are optional. Pins stay contiguous: a slot may only be filled when the one
    /// before it is set, and turning a slot off removes it so the later picks move up.
    public func setMenuBarPin(_ pin: MenuBarPin?, at index: Int) {
        guard !savingMenuBarPins, (0 ..< MenuBarPin.maximumCount).contains(index) else { return }
        let pins = Self.menuBarPins(menuBarPins, setting: pin, at: index)
        guard Set(pins).count == pins.count, pins != menuBarPins else { return }
        savingMenuBarPins = true
        menuBarPinsError = nil
        Task { @MainActor in
            defer { savingMenuBarPins = false }
            do {
                try await client.selectProvider(personal.state.value?.selectedProviderID ?? "codex", menuBarPins: pins)
                pendingMenuBarPins = pins
                if pins.contains(.workCursor) { work.load(.cached) }
                if pins.contains(.workDaily) { workDailyValue.load(.cached) }
                personal.load(.cached)
            } catch {
                menuBarPinsError = "Could not save menu bar choices. Try again."
            }
        }
    }

    static func menuBarPins(_ current: [MenuBarPin], setting pin: MenuBarPin?, at index: Int) -> [MenuBarPin] {
        var pins = current
        if let pin {
            if pins.indices.contains(index) {
                pins[index] = pin
            } else if index == pins.count {
                pins.append(pin)
            }
        } else if index > 0, pins.indices.contains(index) {
            pins.remove(at: index)
        }
        return Array(pins.prefix(MenuBarPin.maximumCount))
    }

    private func loadVisibleWorkFeed(_ mode: FetchMode) {
        if workTab == .copilot {
            copilot.load(mode)
        } else {
            work.load(mode)
        }
    }

    private func loadMenuBarSource() {
        // Always fetch the small tray contract so browser changes are discovered even in Work mode.
        personal.load(.live)
        if let pins = pendingMenuBarPins ?? personal.state.value?.menuBarPins {
            if pins.contains(.workCursor) { work.load(.cached) }
            if pins.contains(.workDaily) { workDailyValue.load(.cached) }
            return
        }
        switch menuBarSource {
        case .personal:
            personal.load(.live)
        case .workDailyValue:
            workDailyValue.load(.cached)
        }
    }

    public func open(_ destination: Destination) {
        NSWorkspace.shared.open(client.url(for: destination))
    }
}
