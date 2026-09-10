import AppKit
import Combine
import Foundation
import SwiftUI

private let apiBase = URL(string: "http://127.0.0.1:3999")!

struct TrayPayload: Codable {
    let schemaVersion: Int
    let selectedProvider: String
    let selectedProviderName: String
    let quotaWindow: String
    let available: Bool
    let selectedWindow: TrayWindow?
    let error: String?
    let refreshedAt: String
    let providers: [TrayProvider]
    let ranking: [TrayRanking]
    let freeModels: [FreeModel]
}

struct TrayWindow: Codable {
    let id: String
    let name: String
    let remainingPercent: Double
    let resetDescription: String?
}

struct TrayProvider: Codable, Identifiable {
    let id: String
    let displayName: String
    let plan: String?
    let available: Bool
    let error: String?
    let lastUpdated: String
    let limits: [TrayLimit]
}

struct TrayLimit: Codable, Identifiable {
    let id: String
    let name: String
    let remainingPercent: Double?
    let valueLabel: String
    let resetDescription: String?
}

struct TrayRanking: Codable, Identifiable {
    var id: String { provider }
    let provider: String
    let displayName: String
    let score: Double
    let bottleneckLimitName: String?
    let available: Bool
}

struct FreeModel: Codable, Identifiable {
    let id: String
    let displayName: String
    let note: String?
}

@MainActor
final class UsageStore: ObservableObject {
    @Published var payload: TrayPayload?
    @Published var error: String?
    @Published var loading = false
    @Published var selectingProviderID: String?
    var onPayload: ((TrayPayload?) -> Void)?
    private var timer: Timer?

    func start() {
        load(live: true)
        timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.load(live: true) }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    func load(live: Bool = false) {
        guard !loading else { return }
        loading = true
        Task {
            defer { loading = false }
            do {
                let next = try await fetchPayload(live: live)
                payload = next
                error = nil
                onPayload?(next)
            } catch {
                self.error = "Start Model Usage on port 3999. \(error.localizedDescription)"
                onPayload?(payload)
            }
        }
    }

    func selectProvider(_ providerID: String) {
        guard selectingProviderID == nil, providerID != payload?.selectedProvider else { return }
        selectingProviderID = providerID
        Task {
            defer { selectingProviderID = nil }
            do {
                var request = URLRequest(url: apiBase.appendingPathComponent("api/tray"))
                request.httpMethod = "PUT"
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try JSONEncoder().encode(
                    TrayPreferenceRequest(
                        mode: "fixed",
                        provider: providerID,
                        quotaWindow: "five-hour"
                    )
                )
                let (_, response) = try await URLSession.shared.data(for: request)
                guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                    throw URLError(.badServerResponse)
                }
                let next = try await fetchPayload(live: false)
                payload = next
                error = nil
                onPayload?(next)
            } catch {
                self.error = "Could not change the menu bar provider. \(error.localizedDescription)"
            }
        }
    }

    private func fetchPayload(live: Bool) async throws -> TrayPayload {
        var components = URLComponents(
            url: apiBase.appendingPathComponent("api/tray"),
            resolvingAgainstBaseURL: false
        )!
        if live { components.queryItems = [URLQueryItem(name: "live", value: "1")] }
        let (data, response) = try await URLSession.shared.data(from: components.url!)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        let next = try JSONDecoder().decode(TrayPayload.self, from: data)
        guard next.schemaVersion == 1 else { throw URLError(.cannotParseResponse) }
        return next
    }
}

private struct TrayPreferenceRequest: Encodable {
    let mode: String
    let provider: String
    let quotaWindow: String
}

@main
struct ModelUsageMenuMain {
    static func main() {
        let application = NSApplication.shared
        let delegate = AppDelegate()
        application.delegate = delegate
        application.setActivationPolicy(.accessory)
        application.run()
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let store = UsageStore()
    private var statusItem: NSStatusItem!
    private let popover = NSPopover()

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: 124)
        if let button = statusItem.button {
            button.image = NSImage(systemSymbolName: "brain.head.profile", accessibilityDescription: "Model Usage")
            button.imagePosition = .imageLeading
            button.alignment = .left
            button.font = .monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
            button.title = "—"
            button.target = self
            button.action = #selector(togglePopover)
        }

        popover.behavior = .transient
        popover.animates = true
        popover.contentSize = NSSize(width: 480, height: 690)
        popover.contentViewController = NSHostingController(rootView: ContentView(store: store))

        store.onPayload = { [weak self] payload in
            guard let button = self?.statusItem.button else { return }
            button.title = menuBarTitle(payload)
            button.toolTip = menuBarTooltip(payload)
        }
        store.start()
    }

    func applicationWillTerminate(_ notification: Notification) {
        store.stop()
    }

    @objc private func togglePopover() {
        guard let button = statusItem.button else { return }
        if popover.isShown {
            popover.performClose(nil)
        } else {
            store.load()
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            popover.contentViewController?.view.window?.makeKey()
        }
    }
}

struct ContentView: View {
    @ObservedObject var store: UsageStore
    @State private var tab = 0

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "brain.head.profile")
                    .font(.title)
                    .foregroundStyle(capacityColor(store.payload?.selectedWindow?.remainingPercent))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Model Usage").font(.headline)
                    Text(headline).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Button { store.load(live: true) } label: {
                    Image(systemName: "arrow.clockwise")
                }
                .disabled(store.loading)
                Button { NSWorkspace.shared.open(apiBase) } label: {
                    Image(systemName: "arrow.up.right.square")
                }
            }

            Picker("Section", selection: $tab) {
                Text("Usage").tag(0)
                Text("Best").tag(1)
                Text("Free").tag(2)
            }
            .pickerStyle(.segmented)

            Divider()

            Group {
                if let payload = store.payload {
                    switch tab {
                    case 1: RankingView(ranking: payload.ranking)
                    case 2: FreeModelsView(models: payload.freeModels)
                    default: ProvidersView(
                        providers: payload.providers,
                        selectedProviderID: payload.selectedProvider,
                        selectingProviderID: store.selectingProviderID,
                        onSelect: store.selectProvider
                    )
                    }
                } else {
                    VStack(spacing: 10) {
                        ProgressView().opacity(store.loading ? 1 : 0)
                        Text(store.error ?? "Connecting to 127.0.0.1:3999…")
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .padding(16)
        .frame(width: 480, height: 690)
    }

    private var headline: String {
        guard let payload = store.payload else { return store.error ?? "Local five-hour capacity" }
        guard let window = payload.selectedWindow else { return "\(payload.selectedProviderName) unavailable" }
        return "\(payload.selectedProviderName) · \(Int(window.remainingPercent.rounded()))% \(window.name.lowercased()) remaining\(detailResetSuffix(window, providerID: payload.selectedProvider))"
    }
}

struct ProvidersView: View {
    let providers: [TrayProvider]
    let selectedProviderID: String
    let selectingProviderID: String?
    let onSelect: (String) -> Void

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 10) {
                ForEach(providers) { provider in
                    VStack(alignment: .leading, spacing: 9) {
                        HStack {
                            Text(provider.displayName).font(.headline)
                            if let plan = provider.plan {
                                Text(compactPlan(plan))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            Spacer()
                            providerSelectionButton(provider)
                            Text(provider.available ? "CONNECTED" : "UNAVAILABLE")
                                .font(.caption2.bold())
                                .foregroundStyle(provider.available ? Color.green : Color.pink)
                        }
                        if let error = provider.error {
                            Text(error).font(.caption).foregroundStyle(.orange)
                        }
                        ForEach(provider.limits) { limit in
                            VStack(spacing: 5) {
                                HStack(alignment: .firstTextBaseline, spacing: 6) {
                                    Text(limit.name).font(.caption).lineLimit(1)
                                    Spacer(minLength: 8)
                                    if let reset = limit.resetDescription {
                                        Text(limitResetLabel(reset, providerID: provider.id))
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                    }
                                    Text(limit.valueLabel)
                                        .font(.caption.bold())
                                        .foregroundStyle(capacityColor(limit.remainingPercent))
                                        .lineLimit(1)
                                }
                                if let percent = limit.remainingPercent {
                                    RainbowBar(percent: percent).frame(height: 8)
                                }
                            }
                        }
                    }
                    .padding(12)
                    .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).stroke(Color.secondary.opacity(0.25)))
                }
            }
        }
    }

    @ViewBuilder
    private func providerSelectionButton(_ provider: TrayProvider) -> some View {
        let isSelected = provider.id == selectedProviderID
        let isSelecting = provider.id == selectingProviderID

        Button {
            onSelect(provider.id)
        } label: {
            if isSelecting {
                ProgressView().controlSize(.small)
            } else {
                Image(systemName: isSelected ? "eye" : "eye.slash")
            }
        }
        .buttonStyle(.plain)
        .frame(width: 24, height: 24)
        .contentShape(Rectangle())
        .foregroundStyle(isSelected ? Color.accentColor : Color.secondary)
        .disabled(isSelected || selectingProviderID != nil)
        .help(isSelected ? "Currently shown in the menu bar" : "Show \(provider.displayName) usage in the menu bar")
        .accessibilityLabel(
            isSelected
                ? "\(provider.displayName), shown in menu bar"
                : "Show \(provider.displayName) in menu bar"
        )
    }
}

private func compactPlan(_ plan: String) -> String {
    plan.components(separatedBy: " · ").first ?? plan
}

private func menuBarTitle(_ payload: TrayPayload?) -> String {
    guard let payload, let window = payload.selectedWindow else { return "n/a" }
    let percent = Int(window.remainingPercent.rounded())
    guard let reset = window.resetDescription, !reset.isEmpty else { return "\(percent)%" }
    if payload.selectedProvider == "cursor", let days = cursorDaysLeft(reset) {
        return "\(percent)% · \(compactDaysLeft(days))"
    }
    return "\(percent)% · \(reset)"
}

private func menuBarTooltip(_ payload: TrayPayload?) -> String {
    guard let payload, let window = payload.selectedWindow else { return "Model Usage unavailable" }
    return "\(payload.selectedProviderName) — \(Int(window.remainingPercent.rounded()))% \(window.name.lowercased()) remaining\(detailResetSuffix(window, providerID: payload.selectedProvider))"
}

private func detailResetSuffix(_ window: TrayWindow, providerID: String) -> String {
    guard let reset = window.resetDescription, !reset.isEmpty else { return "" }
    if providerID == "cursor", let days = cursorDaysLeft(reset) {
        return " · \(days)"
    }
    return " · resets in \(reset)"
}

private func limitResetLabel(_ reset: String, providerID: String) -> String {
    if providerID == "cursor", let days = cursorDaysLeft(reset) {
        return days
    }
    return "Reset \(reset)"
}

private func cursorDaysLeft(_ reset: String) -> String? {
    guard
        let opening = reset.lastIndex(of: "("),
        let closing = reset.lastIndex(of: ")"),
        opening < closing
    else { return nil }

    let value = String(reset[reset.index(after: opening)..<closing])
    return value.hasSuffix(" day left") || value.hasSuffix(" days left") ? value : nil
}

private func compactDaysLeft(_ days: String) -> String {
    days.replacingOccurrences(of: " days left", with: "d left")
        .replacingOccurrences(of: " day left", with: "d left")
}

struct RankingView: View {
    let ranking: [TrayRanking]

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 9) {
                ForEach(Array(ranking.enumerated()), id: \.element.id) { index, item in
                    HStack {
                        Text("\(index + 1)").foregroundStyle(.secondary).frame(width: 22)
                        VStack(alignment: .leading) {
                            Text(item.displayName).fontWeight(.semibold)
                            Text(item.bottleneckLimitName ?? "Unavailable").font(.caption2).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(item.available ? "\(Int(item.score.rounded()))%" : "n/a")
                            .font(.title3.bold())
                            .foregroundStyle(capacityColor(item.available ? item.score : nil))
                    }
                    .padding(12)
                    .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 9))
                }
            }
        }
    }
}

struct FreeModelsView: View {
    let models: [FreeModel]

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 8) {
                if models.isEmpty {
                    Text("No free-model snapshot available.").foregroundStyle(.secondary)
                }
                ForEach(models) { model in
                    HStack {
                        VStack(alignment: .leading) {
                            Text(model.displayName).fontWeight(.semibold).foregroundStyle(.green)
                            Text(model.id).font(.caption2).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(model.note ?? "FREE").font(.caption.bold()).foregroundStyle(.green)
                    }
                    .padding(11)
                    .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 9))
                }
            }
        }
    }
}

struct RainbowBar: View {
    let percent: Double

    var body: some View {
        GeometryReader { geometry in
            let fraction = max(0, min(100, percent)) / 100
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.12))
                LinearGradient(
                    stops: [
                        .init(color: Color(hex: "ef4444"), location: 0.00),
                        .init(color: Color(hex: "ef4444"), location: 0.18),
                        .init(color: Color(hex: "f97316"), location: 0.22),
                        .init(color: Color(hex: "f97316"), location: 0.38),
                        .init(color: Color(hex: "eab308"), location: 0.42),
                        .init(color: Color(hex: "eab308"), location: 0.58),
                        .init(color: Color(hex: "10b981"), location: 0.62),
                        .init(color: Color(hex: "10b981"), location: 0.78),
                        .init(color: Color(hex: "3b82f6"), location: 0.82),
                        .init(color: Color(hex: "3b82f6"), location: 1.00),
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: geometry.size.width)
                .mask(alignment: .leading) {
                    Capsule().frame(width: geometry.size.width * fraction)
                }
            }
        }
    }
}

private func capacityColor(_ percent: Double?) -> Color {
    guard let percent else { return .secondary }
    switch percent {
    case 80...: return Color(hex: "38bdf8")
    case 60..<80: return Color(hex: "34d399")
    case 40..<60: return Color(hex: "facc15")
    case 20..<40: return Color(hex: "fb923c")
    default: return Color(hex: "fb7185")
    }
}

extension Color {
    init(hex: String) {
        let value = UInt64(hex, radix: 16) ?? 0
        self.init(
            .sRGB,
            red: Double((value >> 16) & 0xff) / 255,
            green: Double((value >> 8) & 0xff) / 255,
            blue: Double(value & 0xff) / 255,
            opacity: 1
        )
    }
}
