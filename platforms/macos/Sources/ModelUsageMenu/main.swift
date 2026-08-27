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
                var components = URLComponents(url: apiBase.appendingPathComponent("api/tray"), resolvingAgainstBaseURL: false)!
                if live { components.queryItems = [URLQueryItem(name: "live", value: "1")] }
                let (data, response) = try await URLSession.shared.data(from: components.url!)
                guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                    throw URLError(.badServerResponse)
                }
                let next = try JSONDecoder().decode(TrayPayload.self, from: data)
                guard next.schemaVersion == 1 else { throw URLError(.cannotParseResponse) }
                payload = next
                error = nil
                onPayload?(next)
            } catch {
                self.error = "Start Model Usage on port 3999. \(error.localizedDescription)"
                onPayload?(payload)
            }
        }
    }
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
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            button.image = NSImage(systemSymbolName: "brain.head.profile", accessibilityDescription: "Model Usage")
            button.imagePosition = .imageLeading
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
            button.title = payload?.selectedWindow.map {
                "\(Int($0.remainingPercent.rounded()))%\(resetSuffix($0))"
            } ?? "n/a"
            button.toolTip = payload?.selectedWindow.map {
                "\(payload?.selectedProviderName ?? "Model Usage") — \(Int($0.remainingPercent.rounded()))% five-hour remaining\(resetSuffix($0, prefix: " · resets in "))"
            } ?? "Model Usage unavailable"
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
                    default: ProvidersView(providers: payload.providers)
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
        return "\(payload.selectedProviderName) · \(Int(window.remainingPercent.rounded()))% five-hour remaining\(resetSuffix(window, prefix: " · resets in "))"
    }
}

struct ProvidersView: View {
    let providers: [TrayProvider]

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 10) {
                ForEach(providers) { provider in
                    VStack(alignment: .leading, spacing: 9) {
                        HStack {
                            Text(provider.displayName).font(.headline)
                            Spacer()
                            Text(provider.available ? "CONNECTED" : "UNAVAILABLE")
                                .font(.caption2.bold())
                                .foregroundStyle(provider.available ? Color.green : Color.pink)
                        }
                        if let plan = provider.plan {
                            Text(plan).font(.caption).foregroundStyle(.secondary)
                        }
                        if let error = provider.error {
                            Text(error).font(.caption).foregroundStyle(.orange)
                        }
                        ForEach(provider.limits) { limit in
                            VStack(spacing: 5) {
                                HStack {
                                    Text(limit.name).font(.caption)
                                    Spacer()
                                    Text(limit.valueLabel)
                                        .font(.caption.bold())
                                        .foregroundStyle(capacityColor(limit.remainingPercent))
                                }
                                if let percent = limit.remainingPercent {
                                    RainbowBar(percent: percent).frame(height: 8)
                                }
                                if let reset = limit.resetDescription {
                                    HStack { Spacer(); Text("Reset \(reset)").font(.caption2).foregroundStyle(.secondary) }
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

private func resetSuffix(_ window: TrayWindow, prefix: String = " · ") -> String {
    guard let reset = window.resetDescription, !reset.isEmpty else { return "" }
    return "\(prefix)\(reset)"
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
