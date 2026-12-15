import AppKit
import Charts
import SwiftUI

/// The one popover size, shared by the NSPopover and the SwiftUI root so they cannot drift.
enum PopoverSize {
    static let width: CGFloat = 660
    static let height: CGFloat = 640
}

struct PopoverView: View {
    @ObservedObject var session: Session

    var body: some View {
        VStack(spacing: 12) {
            HeaderView(session: session)
            if session.showsSettings {
                SettingsView(session: session)
            } else {
                HStack(spacing: 8) {
                    Picker("Scope", selection: scopeBinding) {
                        Text("Personal").tag(ScopeChoice.personal)
                        Text("Work").tag(ScopeChoice.work)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .accessibilityLabel("Scope")
                    .frame(maxWidth: .infinity)
                    if session.scope.isWork {
                        Picker("Work view", selection: $session.workTab) {
                            ForEach(WorkTab.allCases, id: \.self) { tab in
                                Text(tab.title).tag(tab)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .accessibilityLabel("Work view")
                        .frame(maxWidth: .infinity)
                    } else {
                        Picker("Section", selection: personalTabBinding) {
                            ForEach(PersonalTab.allCases, id: \.self) { tab in
                                Text(tab.title).tag(tab)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .accessibilityLabel("Section")
                        .frame(maxWidth: .infinity)
                    }
                }
                Divider()
                content
            }
            FooterView(session: session)
        }
        .padding(16)
        .frame(width: PopoverSize.width, height: PopoverSize.height)
        .background(keyboardShortcuts)
    }

    private var keyboardShortcuts: some View {
        Group {
            Button("Personal") { session.scope = .personal(session.scope.personalTab) }
                .keyboardShortcut("p", modifiers: [])
            Button("Work") { session.scope = .work(returnTo: session.scope.personalTab) }
                .keyboardShortcut("w", modifiers: [])
            Button("Usage") { session.scope = .personal(.usage) }
                .keyboardShortcut("1", modifiers: [])
            Button("Best") { session.scope = .personal(.best) }
                .keyboardShortcut("2", modifiers: [])
            Button("Free") { session.scope = .personal(.free) }
                .keyboardShortcut("3", modifiers: [])
            Button("Me") {
                session.scope = .work(returnTo: session.scope.personalTab)
                session.workTab = .me
            }
            .keyboardShortcut("4", modifiers: [])
            Button("Team") {
                session.scope = .work(returnTo: session.scope.personalTab)
                session.workTab = .team
            }
            .keyboardShortcut("5", modifiers: [])
            Button("Copilot") {
                session.scope = .work(returnTo: session.scope.personalTab)
                session.workTab = .copilot
            }
            .keyboardShortcut("6", modifiers: [])
        }
        .hidden()
        .frame(width: 0, height: 0)
    }

    private var scopeBinding: Binding<ScopeChoice> {
        Binding(
            get: { session.scope.isWork ? .work : .personal },
            set: { choice in
                let tab = session.scope.personalTab
                session.scope = choice == .work ? .work(returnTo: tab) : .personal(tab)
            }
        )
    }

    private var personalTabBinding: Binding<PersonalTab> {
        Binding(
            get: { session.scope.personalTab },
            set: { session.scope = .personal($0) }
        )
    }

    @ViewBuilder private var content: some View {
        switch session.scope {
        case .personal(let tab):
            PersonalContent(session: session, state: session.personal.state, tab: tab)
        case .work:
            if session.workTab == .copilot {
                CopilotContent(state: session.copilot.state)
            } else {
                WorkContent(state: session.work.state, tab: session.workTab)
            }
        }
    }

    private enum ScopeChoice: Hashable {
        case personal, work
    }
}

struct HeaderView: View {
    @ObservedObject var session: Session

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "brain.head.profile")
                .font(.title)
                .foregroundStyle(capacityColor(headerTint))
            VStack(alignment: .leading, spacing: 2) {
                Text("Model Usage").font(.headline)
                Text(statusLine).font(.caption).foregroundStyle(.secondary)
                if let selectionError = session.selectionError {
                    Text(selectionError).font(.caption2).foregroundStyle(.orange)
                }
                if let error = session.menuBarPinsError {
                    Text(error).font(.caption2).foregroundStyle(.orange)
                }
            }
            Spacer()
            Menu("Menu bar") {
                MenuBarPickers(session: session)
            }
            .disabled(session.savingMenuBarPins)
            .help("Choose the AIs shown in your menu bar")
            if session.savingMenuBarPins {
                ProgressView().controlSize(.mini)
            }
            Button {
                session.refresh()
            } label: {
                if session.visibleFeedIsBusy {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "arrow.clockwise")
                }
            }
            .disabled(session.visibleFeedIsBusy)
            .keyboardShortcut("r", modifiers: [])
        }
    }

    private var headerTint: Percent? {
        if session.scope.isWork {
            if session.workTab == .copilot {
                return nil
            }
            if session.workTab == .me {
                return session.work.state.value?.viewer?.bottleneckRemaining
            }
            return session.work.state.value?.pool.remaining
        }
        if case let .capacity(_, remaining, _) = session.personal.state.value?.headline {
            return remaining
        }
        return nil
    }

    private var statusLine: String {
        if session.scope.isWork {
            if session.workTab == .copilot {
                return copilotStatus(session.copilot.state)
            }
            return workStatus(session.work.state, tab: session.workTab)
        }
        return MenuBarTitle(session.personal.state).tooltip
    }

    private func copilotStatus(_ state: FeedState<CopilotCapacity>) -> String {
        switch state {
        case .connecting:
            return "Loading Copilot usage…"
        case .offline(let error):
            return error.userMessage
        case .current(let copilot), .stale(let copilot, _):
            let cached = {
                if case .stale = state { return " · cached" }
                return ""
            }()
            return "\(copilot.org) · \(copilot.periodLabel)\(cached)"
        }
    }

    private func workStatus(_ state: FeedState<WorkCapacity>, tab: WorkTab) -> String {
        switch state {
        case .connecting:
            return "Loading team usage…"
        case .offline(let error):
            return error.userMessage
        case .current(let work), .stale(let work, _):
            let cached = {
                if case .stale = state { return " · cached" }
                return ""
            }()
            if tab == .me {
                let who = work.viewer?.email ?? work.viewer?.name ?? "Not a consuming member"
                return "\(who) · \(work.periodLabel)\(cached)"
            }
            return "\(work.teamName) · \(work.periodLabel)\(cached)"
        }
    }
}

struct FooterView: View {
    @ObservedObject var session: Session

    var body: some View {
        HStack {
            Button("Full window") {
                session.open(session.scope.fullWindow)
            }
            .keyboardShortcut("o", modifiers: [])
            Spacer()
            if session.showsSettings {
                Button("Done") {
                    session.showsSettings = false
                }
                .keyboardShortcut(.cancelAction)
            } else {
                Button("Settings") {
                    session.showsSettings = true
                }
                .keyboardShortcut(",", modifiers: .command)
            }
        }
    }
}

struct SettingsView: View {
    @ObservedObject var session: Session

    private let presets: [(name: String, hex: String)] = [
        ("White", "FFFFFF"),
        ("Silver", "D1D1D6"),
        ("Yellow", "FFD60A"),
        ("Orange", "FF9F0A"),
        ("Sky", "64D2FF"),
        ("Black", "000000"),
    ]

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Menu bar indicators").font(.headline)
                    Text("Choose one to four indicators. Three or four add a second column with compact labels. Changes save automatically; quota reset countdowns stay visible.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                MenuBarPickers(session: session)
                    .pickerStyle(.menu)
                    .disabled(session.savingMenuBarPins)
                Divider()
                VStack(alignment: .leading, spacing: 6) {
                    Text("Menu bar colour").font(.headline)
                    Text(inkCaption)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Picker("Menu bar colour mode", selection: modeBinding) {
                    Text("Automatic").tag(MenuBarInkMode.automatic)
                    Text("Custom").tag(MenuBarInkMode.custom)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .accessibilityLabel("Menu bar colour mode")
                if case .custom = session.menuBarInk {
                    HStack(spacing: 10) {
                        ForEach(presets, id: \.hex) { preset in
                            Button {
                                session.menuBarInk = .custom(hex: preset.hex)
                            } label: {
                                Circle()
                                    .fill(Color(hex: preset.hex))
                                    .frame(width: 22, height: 22)
                                    .overlay(
                                        Circle().stroke(Color.primary.opacity(0.35), lineWidth: 1)
                                    )
                                    .overlay(alignment: .center) {
                                        if session.menuBarInk == .custom(hex: preset.hex) {
                                            Image(systemName: "checkmark")
                                                .font(.caption2.bold())
                                                .foregroundStyle(checkmarkColor(for: preset.hex))
                                        }
                                    }
                            }
                            .buttonStyle(.plain)
                            .help(preset.name)
                            .accessibilityLabel(preset.name)
                        }
                        ColorPicker("Custom colour", selection: customColorBinding, supportsOpacity: false)
                            .labelsHidden()
                            .frame(width: 28, height: 28)
                            .help("Custom colour")
                            .accessibilityLabel("Custom colour")
                    }
                }
                Toggle("Background behind text", isOn: $session.menuBarBackdrop)
                    .toggleStyle(.switch)
                    .help("A translucent pill behind the menu bar text so it stays readable on busy wallpapers")
                Divider()
                Button("Open provider settings…") {
                    session.open(.settings)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var inkCaption: String {
        switch session.menuBarInk {
        case .automatic:
            return "Automatic follows the wallpaper. Switch to Custom if the percentage still disappears."
        case .custom:
            return "Pick a colour that contrasts with your wallpaper. White is usually right on a dark desktop."
        }
    }

    private var modeBinding: Binding<MenuBarInkMode> {
        Binding(
            get: {
                if case .custom = session.menuBarInk { return .custom }
                return .automatic
            },
            set: { mode in
                switch mode {
                case .automatic:
                    session.menuBarInk = .automatic
                case .custom:
                    if case .custom = session.menuBarInk { return }
                    session.menuBarInk = .custom(hex: "FFFFFF")
                }
            }
        )
    }

    private var customColorBinding: Binding<Color> {
        Binding(
            get: {
                if case .custom(let hex) = session.menuBarInk {
                    return Color(hex: hex)
                }
                return Color(hex: "FFFFFF")
            },
            set: { color in
                session.menuBarInk = .custom(hex: hexString(from: color))
            }
        )
    }

    private func checkmarkColor(for hex: String) -> Color {
        hex == "FFFFFF" || hex == "D1D1D6" || hex == "FFD60A" ? .black : .white
    }

    private enum MenuBarInkMode: Hashable {
        case automatic, custom
    }
}

struct MenuBarPickers: View {
    @ObservedObject var session: Session

    var body: some View {
        ForEach(0 ..< MenuBarPin.maximumCount, id: \.self) { index in
            Picker("Indicator \(index + 1)", selection: selection(index)) {
                if index > 0 {
                    Text("Off").tag(Optional<MenuBarPin>.none)
                }
                ForEach(MenuBarPin.allCases.filter { !$0.isWork }, id: \.self) { pin in
                    option(pin, index: index)
                }
                Divider()
                ForEach(MenuBarPin.allCases.filter(\.isWork), id: \.self) { pin in
                    option(pin, index: index)
                }
            }
            // Pins stay contiguous: a slot opens once the one before it is set.
            .disabled(index > session.menuBarPins.count)
        }
        if let error = session.menuBarPinsError {
            Text(error)
        }
    }

    private func selection(_ index: Int) -> Binding<MenuBarPin?> {
        Binding(
            get: { session.menuBarPins.indices.contains(index) ? session.menuBarPins[index] : nil },
            set: { session.setMenuBarPin($0, at: index) }
        )
    }

    private func option(_ pin: MenuBarPin, index: Int) -> some View {
        Text(pin.title)
            .tag(Optional(pin))
            .disabled(session.menuBarPins.enumerated().contains { $0.offset != index && $0.element == pin })
    }
}

private func hexString(from color: Color) -> String {
    guard let rgb = NSColor(color).usingColorSpace(.sRGB) else { return "FFFFFF" }
    let red = Int((rgb.redComponent * 255).rounded())
    let green = Int((rgb.greenComponent * 255).rounded())
    let blue = Int((rgb.blueComponent * 255).rounded())
    return String(format: "%02X%02X%02X", red, green, blue)
}

struct PersonalContent: View {
    @ObservedObject var session: Session
    let state: FeedState<PersonalCapacity>
    let tab: PersonalTab

    var body: some View {
        switch state {
        case .connecting:
            ConnectHint(message: "Connecting to 127.0.0.1:3999…", spinning: true)
        case .offline(let error):
            ConnectHint(message: error.userMessage, spinning: false)
        case .current(let value):
            personalTabs(value)
        case .stale(let value, let error):
            VStack(spacing: 8) {
                StaleBanner(error: error)
                personalTabs(value)
            }
        }
    }

    @ViewBuilder private func personalTabs(_ value: PersonalCapacity) -> some View {
        switch tab {
        case .usage:
            ProvidersView(session: session, capacity: value)
        case .best:
            RankingView(ranking: value.ranking)
        case .free:
            FreeModelsView(models: value.freeModels)
        }
    }
}

struct WorkContent: View {
    let state: FeedState<WorkCapacity>
    let tab: WorkTab

    var body: some View {
        switch state {
        case .connecting:
            ConnectHint(message: "Loading team usage…", spinning: true)
        case .offline(let error):
            ConnectHint(message: error.userMessage, spinning: false)
        case .current(let work):
            workTabs(work)
        case .stale(let work, let error):
            VStack(spacing: 8) {
                StaleBanner(error: error)
                workTabs(work)
            }
        }
    }

    @ViewBuilder private func workTabs(_ work: WorkCapacity) -> some View {
        switch tab {
        case .me:
            WorkMeView(work: work)
        case .team, .copilot:
            WorkTeamView(work: work)
        }
    }
}

struct CopilotContent: View {
    let state: FeedState<CopilotCapacity>

    var body: some View {
        switch state {
        case .connecting:
            ConnectHint(message: "Loading Copilot usage…", spinning: true)
        case .offline(let error):
            ConnectHint(message: error.userMessage, spinning: false)
        case .current(let copilot):
            CopilotView(copilot: copilot)
        case .stale(let copilot, let error):
            VStack(spacing: 8) {
                StaleBanner(error: error)
                CopilotView(copilot: copilot)
            }
        }
    }
}

struct CopilotView: View {
    let copilot: CopilotCapacity

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("AI credits used").font(.caption).foregroundStyle(.secondary)
                        Text(formatCredits(copilot.creditsUsed))
                            .font(.title2.bold().monospacedDigit())
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("Worth").font(.caption).foregroundStyle(.secondary)
                        Text(copilot.creditsValue.formatted)
                            .font(.title2.bold().monospacedDigit())
                    }
                }
                Text("Day \(copilot.daysElapsed) of \(copilot.daysInMonth) · \(copilot.seatCount) seats, \(copilot.activeSeatCount) active")
                    .font(.caption2)
                    .foregroundStyle(.secondary)

                GaugeRow(gauge: copilot.included)

                VStack(spacing: 5) {
                    moneyRow("Credits billed", copilot.creditsBilledValue,
                             detail: "\(formatCredits(copilot.creditsBilled)) past \(formatCredits(copilot.creditsIncluded)) included")
                    moneyRow("Seats", copilot.seats, detail: nil)
                    Divider()
                    moneyRow("Month total so far", copilot.monthTotal, detail: nil, emphasised: true)
                    moneyRow("Projected month end", copilot.projectedTotal, detail: "current pace")
                }
                .font(.caption)

                Divider()
                CopilotDailyChart(days: Array(copilot.daily.suffix(14)))
                CopilotSourceList(sources: Array(copilot.sources.prefix(6)), total: copilot.creditsUsed)

                Text(seatLine)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Text("Credits are organisation-wide; GitHub does not split them per member.")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
            }
        }
    }

    private var seatLine: String {
        guard copilot.viewerHasSeat else {
            return "\(copilot.viewerLogin) has no Copilot seat in \(copilot.org)"
        }
        guard let last = copilot.viewerLastActivity else {
            return "Your seat (\(copilot.viewerLogin)) has no recorded activity"
        }
        let when = last.formatted(.relative(presentation: .named))
        if let editor = copilot.viewerLastEditor {
            return "Your seat (\(copilot.viewerLogin)) last used \(when) in \(editor)"
        }
        return "Your seat (\(copilot.viewerLogin)) last used \(when)"
    }

    private func moneyRow(_ title: String, _ money: Money, detail: String?, emphasised: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).fontWeight(emphasised ? .semibold : .regular)
            if let detail {
                Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            Text(money.formatted)
                .fontWeight(emphasised ? .bold : .semibold)
                .monospacedDigit()
        }
    }
}

struct CopilotDailyChart: View {
    let days: [CopilotDay]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Daily credits").font(.subheadline.bold())
                Spacer()
                Text("Last \(days.count) days · org-wide")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            if days.isEmpty {
                Text("No credit usage yet")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 72)
            } else {
                Chart(days) { day in
                    BarMark(
                        x: .value("Day", day.date, unit: .day),
                        y: .value("Credits", day.credits)
                    )
                    .foregroundStyle(Color.accentColor.gradient)
                    .cornerRadius(2)
                }
                .chartYAxis {
                    AxisMarks(position: .leading, values: .automatic(desiredCount: 3)) { value in
                        AxisValueLabel {
                            if let credits = value.as(Int.self) {
                                Text(formatCredits(credits)).font(.system(size: 9))
                            }
                        }
                    }
                }
                .chartXAxis {
                    AxisMarks(values: .stride(by: .day, count: 2)) { value in
                        AxisValueLabel {
                            if let date = value.as(Date.self) {
                                Text(date, format: .dateTime.day()).font(.system(size: 9))
                            }
                        }
                    }
                }
                .frame(height: 96)
                .accessibilityLabel("Copilot AI credits by day")
            }
        }
    }
}

struct CopilotSourceList: View {
    let sources: [CopilotSource]
    let total: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Where credits go").font(.subheadline.bold())
            if sources.isEmpty {
                Text("No credit usage yet")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(sources.enumerated()), id: \.element.id) { index, source in
                        HStack(spacing: 8) {
                            Text(source.name.isEmpty ? "No repo · IDE, CLI & chat" : source.name)
                                .font(.caption)
                                .lineLimit(1)
                            Spacer(minLength: 8)
                            Text("\(share(source))% · \(source.value.formatted)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        .padding(.vertical, 5)
                        if index < sources.count - 1 {
                            Divider()
                        }
                    }
                }
                .padding(.horizontal, 8)
                .background(.quaternary.opacity(0.35), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    private func share(_ source: CopilotSource) -> Int {
        total > 0 ? Int((Double(source.credits) / Double(total) * 100).rounded()) : 0
    }
}

func formatCredits(_ credits: Int) -> String {
    if credits >= 10_000 {
        return String(format: "%.1fk", Double(credits) / 1000)
    }
    return credits.formatted(.number.grouping(.automatic))
}

struct ConnectHint: View {
    let message: String
    let spinning: Bool

    var body: some View {
        VStack(spacing: 10) {
            ProgressView().opacity(spinning ? 1 : 0)
            Text(message)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct StaleBanner: View {
    let error: FeedError

    var body: some View {
        Text(error.userMessage)
            .font(.caption)
            .foregroundStyle(.orange)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(8)
            .background(.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
    }
}

public func providerRows(_ ids: [String]) -> [[String]] {
    let present = Set(ids)
    let first = ["codex", "claude"].filter(present.contains)
    var rows = first.isEmpty ? [] : [first]
    if present.contains("cursor") { rows.append(["cursor"]) }
    if present.contains("antigravity") { rows.append(["antigravity"]) }
    var placed = Set(rows.flatMap { $0 }).union(["muse", "qwen"])
    for id in ids where !placed.contains(id) {
        placed.insert(id)
        rows.append([id])
    }
    return rows
}

/// How a gauge's bar reads. Quota windows show what is left (`remaining`, the rainbow); a monthly credit pool
/// like Qwen's shows what has been spent (`used`, one calm colour) so the bar grows through the month.
public enum GaugeFill: Hashable, Sendable {
    case remaining
    case used
}

public func gaugeFill(providerID: String) -> GaugeFill {
    providerID == "qwen" ? .used : .remaining
}

public func personalGaugeColumns(providerID: String, ids: [String]) -> [[String]] {
    if providerID == "cursor" {
        return [ids.filter { !["api-models", "other-models"].contains($0) }]
    }
    guard providerID == "antigravity" else { return [ids] }
    let left = ["gemini-argon-wtu-weekly", "gemini-5h", "gemini-weekly"]
    let right = ["3p-5h", "3p-weekly"]
    let known = Set(left + right)
    return [left.filter { ids.contains($0) } + ids.filter { !known.contains($0) },
            right.filter { ids.contains($0) }]
}

struct ProvidersView: View {
    @ObservedObject var session: Session
    let capacity: PersonalCapacity

    var body: some View {
        ScrollView(showsIndicators: false) {
            ProvidersList(session: session, capacity: capacity)
        }
    }
}

/// The provider rows on their own so offscreen renders (and any future
/// non-scrolling host) skip the ScrollView wrapper.
struct ProvidersList: View {
    @ObservedObject var session: Session
    let capacity: PersonalCapacity

    var body: some View {
        LazyVStack(spacing: 8) {
            ForEach(providerRows(capacity.providers.map(\.id)), id: \.self) { row in
                providerRow(row)
            }
        }
    }

    @ViewBuilder
    private func providerRow(_ row: [String]) -> some View {
        let byID = Dictionary(capacity.providers.map { ($0.id, $0) }) { first, _ in first }
        if row == ["cursor"], let cursor = byID["cursor"] {
            HStack(spacing: 8) {
                providerCard(cursor, stretchToRowHeight: true)
                GrokCard(provider: cursor)
            }
        } else if row.count == 2, let first = byID[row[0]], let second = byID[row[1]] {
            HStack(alignment: .top, spacing: 8) {
                providerCard(first, stretchToRowHeight: true)
                providerCard(second, stretchToRowHeight: true)
            }
        } else if let provider = byID[row.first ?? ""] {
            providerCard(provider, stretchToRowHeight: false, twoColumnGauges: provider.id == "antigravity")
        }
    }

    private func providerCard(
        _ provider: Provider,
        stretchToRowHeight: Bool,
        twoColumnGauges: Bool = false
    ) -> ProviderCard {
        ProviderCard(
            provider: provider,
            selectedProviderID: capacity.selectedProviderID,
            canSelect: capacity.menuBarPins == nil,
            selectingProviderID: session.selectingProviderID,
            onSelect: session.selectProvider,
            stretchToRowHeight: stretchToRowHeight,
            twoColumnGauges: twoColumnGauges,
            now: session.now
        )
    }
}

private struct GrokCard: View {
    let provider: Provider

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Label("Grok", systemImage: "sparkles").font(.headline)
                Spacer()
                Text("Remaining").font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                ring(.cursor, "Weekly", .mint)
                ring(.cursorAPI, "API monthly", .purple)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(LinearGradient(colors: [.mint.opacity(0.1), .purple.opacity(0.13)], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(Color.secondary.opacity(0.25)))
        .help("Grok shares the Cursor models pool. API usage comes from Cursor’s separate API pool.")
    }

    private func ring(_ pin: MenuBarPin, _ label: String, _ color: Color) -> some View {
        let value = provider.limits.first { pin.limitIDs.contains($0.id) }?.remaining?.value
        return VStack(spacing: 4) {
            ZStack {
                Circle().stroke(.secondary.opacity(0.18), lineWidth: 5)
                Circle().trim(from: 0, to: CGFloat(value ?? 0) / 100)
                    .stroke(AngularGradient(colors: [color, .cyan, color], center: .center), style: StrokeStyle(lineWidth: 5, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text(value.map { "\($0)%" } ?? "—").font(.caption.bold()).monospacedDigit()
            }
            .frame(width: 48, height: 48)
            Text(label).font(.caption)
        }
        .frame(maxWidth: .infinity)
    }
}

struct ProviderCard: View {
    @Environment(\.colorScheme) private var scheme
    let provider: Provider
    let selectedProviderID: String
    let canSelect: Bool
    let selectingProviderID: String?
    let onSelect: (String) -> Void
    var stretchToRowHeight = false
    var twoColumnGauges = false
    var now = Date()

    var body: some View {
        let fill = gaugeFill(providerID: provider.id)
        let heading = accountHeading(displayName: provider.displayName, plan: provider.plan)
        let card = VStack(alignment: .leading, spacing: 7) {
            HStack(alignment: .center, spacing: 8) {
                Text(heading.title).font(.headline)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                if let detail = heading.detail {
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                Spacer(minLength: 8)
                if provider.isEstimate {
                    Text("ESTIMATE")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                        .help("Estimated from local logs, not read from the provider")
                }
                if canSelect { providerSelectionButton }
                Text(statusLabel(provider.status))
                    .font(.caption2.bold())
                    .foregroundStyle(statusColor(provider.status))
            }
            if case let .unavailable(reason) = provider.status, let reason {
                Text(reason).font(.caption).foregroundStyle(.orange)
            }
            if case .connected = provider.status, let resets = provider.manualResets?.active(at: now) {
                HStack(spacing: 5) {
                    Label(resets.count == 1 ? "1 reset" : "\(resets.count) resets", systemImage: "arrow.counterclockwise.circle.fill")
                        .font(.caption.bold())
                        .foregroundStyle(scheme == .dark ? Color.mint : Color(hex: "006859"))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(.mint.opacity(0.12), in: Capsule())
                    if let expiry = resets.expiries.first {
                        Text("\(resets.count > 1 ? "First expires" : "Expires") \(expiry.formatted(.dateTime.day().month(.abbreviated).hour().minute()))")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    }
                }
                .help("Manual resets available. The date shows the earliest expiry in local time.")
            }
            let columns = personalGaugeColumns(providerID: provider.id, ids: provider.limits.map(\.id))
            let gauges = Dictionary(provider.limits.map { ($0.id, $0) }) { first, _ in first }
            let segmented = provider.id == "claude"
            if segmented || provider.id == "codex",
               let session = gauges[segmented ? "five_hour" : "primary"],
               let week = gauges[segmented ? "seven_day" : "secondary"],
               let core = session.remaining, let outline = week.remaining {
                PairedQuotaBar(segmented: segmented, session: session, week: week, core: core, outline: outline, now: now)
                ForEach(provider.limits.filter { $0.id != session.id && $0.id != week.id }) { gauge in
                    GaugeRow(gauge: gauge, now: now)
                }
            } else if twoColumnGauges {
                HStack(alignment: .top, spacing: 8) {
                    ForEach(columns.indices, id: \.self) { index in
                        VStack(alignment: .leading, spacing: 7) {
                            ForEach(columns[index], id: \.self) { id in
                                if let gauge = gauges[id] { GaugeRow(gauge: gauge, fill: fill, now: now) }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .topLeading)
                    }
                }
            } else {
                ForEach(columns[0], id: \.self) { id in
                    if let gauge = gauges[id] { GaugeRow(gauge: gauge, fill: fill, now: now) }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .padding(10)
        Group {
            if stretchToRowHeight {
                card.frame(maxHeight: .infinity, alignment: .topLeading)
            } else {
                card
            }
        }
        .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(Color.secondary.opacity(0.25)))
    }

    private func statusLabel(_ status: ProviderStatus) -> String {
        switch status {
        case .connected: return "CONNECTED"
        case .unavailable: return "UNAVAILABLE"
        case .needsReauth: return "REAUTH"
        }
    }

    private func statusColor(_ status: ProviderStatus) -> Color {
        switch status {
        case .connected: return .green
        case .unavailable, .needsReauth: return .pink
        }
    }

    @ViewBuilder
    private var providerSelectionButton: some View {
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

/// Cursor ships `Pro · email`; fold the tier into the name so the email can sit beside it.
/// A one-word plan (Plus, Pro, Max) also joins the name. Longer labels stay as the detail.
func accountHeading(displayName: String, plan: String?) -> (title: String, detail: String?) {
    let trimmed = plan?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !trimmed.isEmpty else {
        return (displayName, nil)
    }
    let parts = trimmed.split(separator: "·", maxSplits: 1).map {
        $0.trimmingCharacters(in: .whitespaces)
    }
    if parts.count == 2, !parts[0].isEmpty, !parts[1].isEmpty {
        return ("\(displayName) \(parts[0])", parts[1])
    }
    if !trimmed.contains(where: { $0.isWhitespace }) {
        return ("\(displayName) \(trimmed)", nil)
    }
    return (displayName, trimmed)
}

struct RankingView: View {
    let ranking: [Rank]

    var body: some View {
        ScrollView(showsIndicators: false) {
            LazyVStack(spacing: 9) {
                ForEach(Array(ranking.enumerated()), id: \.element.id) { index, item in
                    HStack {
                        Text("\(index + 1)").foregroundStyle(.secondary).frame(width: 22)
                        VStack(alignment: .leading) {
                            Text(item.displayName).fontWeight(.semibold)
                            Text(item.bottleneck ?? "Unavailable")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(item.score.map { "\($0.value)%" } ?? "n/a")
                            .font(.title3.bold())
                            .foregroundStyle(capacityColor(item.score))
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
        ScrollView(showsIndicators: false) {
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

struct WorkMeView: View {
    let work: WorkCapacity

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 12) {
                if let viewer = work.viewer {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(viewer.name).font(.headline)
                        if let email = viewer.email {
                            Text(email).font(.caption).foregroundStyle(.secondary)
                        }
                        Text(work.periodLabel).font(.caption2).foregroundStyle(.secondary)
                    }
                    GaugeRow(gauge: viewer.included)
                    GaugeRow(gauge: viewer.api)
                    HStack {
                        Text("On-demand")
                        Spacer()
                        Text(viewer.onDemand.formatted).fontWeight(.semibold)
                    }
                    .font(.caption)
                    HStack {
                        Text("API valuation")
                        Spacer()
                        Text(viewer.apiSpend.formatted).fontWeight(.semibold)
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    Divider()
                    DailyValueChart(usage: work.viewerDailyUsage)
                    ModelUsageList(usage: Array(work.viewerModelUsage.prefix(10)))
                } else {
                    Text("This Cursor login is not a consuming member of \(work.teamName).")
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

struct DailyValueChart: View {
    let usage: [ViewerDailyUsage]
    @State private var weekOffset = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("Daily value").font(.subheadline.bold())
                Spacer()
                Button {
                    weekOffset = min(weekOffset + 1, oldestWeekOffset)
                } label: {
                    Image(systemName: "chevron.left")
                }
                .buttonStyle(.plain)
                .frame(width: 20, height: 20)
                .disabled(boundedWeekOffset >= oldestWeekOffset)
                .help("Previous week")
                .accessibilityLabel("Previous week")
                Text(dateRangeLabel)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .frame(minWidth: 82)
                    .multilineTextAlignment(.center)
                Button {
                    weekOffset = max(weekOffset - 1, 0)
                } label: {
                    Image(systemName: "chevron.right")
                }
                .buttonStyle(.plain)
                .frame(width: 20, height: 20)
                .disabled(boundedWeekOffset == 0)
                .help("Next week")
                .accessibilityLabel("Next week")
            }
            HStack {
                Text("7 days")
                Spacer()
                Text("\(requestCount) req · \(Money(cents: totalCents).formatted)")
            }
            .font(.caption2)
            .foregroundStyle(.secondary)
            if weekUsage.isEmpty {
                Text("No daily usage yet")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 72)
            } else {
                Chart(weekUsage) { day in
                    BarMark(
                        x: .value("Day", day.date, unit: .day),
                        y: .value("API value", Double(day.apiValue.cents) / 100)
                    )
                    .foregroundStyle(Color.accentColor.gradient)
                    .cornerRadius(2)
                    .annotation(position: .top, spacing: 2) {
                        if day.apiValue.cents > 0 {
                            Text(day.apiValue.formatted)
                                .font(.system(size: 8, weight: .medium).monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .chartYAxis(.hidden)
                .chartXAxis {
                    AxisMarks(values: weekUsage.map(\.date)) { value in
                        AxisValueLabel {
                            if let date = value.as(Date.self) {
                                VStack(spacing: 0) {
                                    Text(date, format: .dateTime.weekday(.abbreviated))
                                    Text(date, format: .dateTime.day().month(.abbreviated))
                                }
                                .font(.system(size: 9))
                                .multilineTextAlignment(.center)
                            }
                        }
                    }
                }
                .frame(height: 104)
                .accessibilityLabel("API valuation by day")
            }
        }
        .padding(.top, 4)
    }

    private var totalCents: Int {
        weekUsage.reduce(0) { $0 + $1.apiValue.cents }
    }

    private var requestCount: Int {
        weekUsage.reduce(0) { $0 + $1.events }
    }

    private var oldestWeekOffset: Int {
        max(0, (usage.count - 1) / 7)
    }

    private var boundedWeekOffset: Int {
        min(weekOffset, oldestWeekOffset)
    }

    private var weekUsage: [ViewerDailyUsage] {
        let end = max(0, usage.count - boundedWeekOffset * 7)
        let start = max(0, end - 7)
        return Array(usage[start ..< end])
    }

    private var dateRangeLabel: String {
        guard let first = weekUsage.first?.date, let last = weekUsage.last?.date else {
            return "No dates"
        }
        return "\(first.formatted(.dateTime.day().month(.abbreviated))) → \(last.formatted(.dateTime.day().month(.abbreviated)))"
    }
}

struct ModelUsageList: View {
    let usage: [ViewerModelUsage]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text("Most used models").font(.subheadline.bold())
                Spacer()
                Text("Billing cycle")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            if usage.isEmpty {
                Text("No model usage yet")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(usage.enumerated()), id: \.element.id) { index, model in
                        HStack(spacing: 8) {
                            Text("\(index + 1)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                                .frame(width: 12, alignment: .trailing)
                            Text(model.modelID)
                                .font(.caption)
                                .lineLimit(1)
                            Spacer(minLength: 8)
                            Text("\(model.events) req · \(model.apiValue.formatted)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        .padding(.vertical, 5)
                        if index < usage.count - 1 {
                            Divider().padding(.leading, 20)
                        }
                    }
                }
                .padding(.horizontal, 8)
                .background(.quaternary.opacity(0.35), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }
}

struct WorkTeamView: View {
    let work: WorkCapacity
    @State private var metric = TeamUsageMetric.realWorld

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("Team pool").font(.subheadline.bold())
                    Spacer()
                    coverageBadge
                }
                GaugeRow(gauge: work.pool)

                HStack(alignment: .firstTextBaseline) {
                    Text("Team usage").font(.subheadline.bold())
                    Spacer()
                    Text("\(work.members.count) seats")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Picker("Rank team by", selection: $metric) {
                    ForEach(TeamUsageMetric.allCases, id: \.self) { metric in
                        Text(metric.title).tag(metric)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .accessibilityLabel("Rank team by")

                LazyVStack(spacing: 0) {
                    ForEach(Array(rankedMembers.enumerated()), id: \.element.id) { index, member in
                        CompactMemberRow(rank: index + 1, member: member, metric: metric)
                        if index < rankedMembers.count - 1 {
                            Divider().padding(.leading, 34)
                        }
                    }
                }
                .background(.quaternary.opacity(0.35), in: RoundedRectangle(cornerRadius: 9))
            }
        }
    }

    private var rankedMembers: [MemberUsage] {
        work.members.sorted(by: ranksBefore)
    }

    private func ranksBefore(_ lhs: MemberUsage, _ rhs: MemberUsage) -> Bool {
        let ordered: Bool
        switch metric {
        case .included:
            ordered = remainingValue(lhs.included) < remainingValue(rhs.included)
        case .api:
            ordered = remainingValue(lhs.api) < remainingValue(rhs.api)
        case .onDemand:
            ordered = lhs.onDemand.cents > rhs.onDemand.cents
        case .realWorld:
            ordered = lhs.apiSpend.cents > rhs.apiSpend.cents
        }
        if metricValue(lhs) == metricValue(rhs) {
            return lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
        }
        return ordered
    }

    private func metricValue(_ member: MemberUsage) -> Int {
        switch metric {
        case .included: return remainingValue(member.included)
        case .api: return remainingValue(member.api)
        case .onDemand: return member.onDemand.cents
        case .realWorld: return member.apiSpend.cents
        }
    }

    private func remainingValue(_ gauge: Gauge) -> Int {
        gauge.remaining?.value ?? 101
    }

    @ViewBuilder private var coverageBadge: some View {
        switch work.coverage {
        case .complete:
            EmptyView()
        case .partial(let note):
            Text(note.isEmpty ? "event scan partial" : note)
                .font(.caption2)
                .foregroundStyle(.orange)
                .lineLimit(2)
        }
    }
}

struct CompactMemberRow: View {
    let rank: Int
    let member: MemberUsage
    let metric: TeamUsageMetric

    var body: some View {
        HStack(spacing: 8) {
            Text("\(rank)")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
                .frame(width: 18, alignment: .trailing)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 5) {
                    Text(member.name).font(.caption.bold()).lineLimit(1)
                    if member.isViewer {
                        Text("YOU")
                            .font(.system(size: 8, weight: .bold))
                            .foregroundStyle(Color.accentColor)
                    }
                }
                Text(member.email ?? member.role)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(valueLabel)
                    .font(.caption.bold().monospacedDigit())
                    .foregroundStyle(valueColor)
                Text(valueCaption)
                    .font(.system(size: 9))
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
    }

    private var valueLabel: String {
        switch metric {
        case .included: return member.included.valueLabel
        case .api: return member.api.valueLabel
        case .onDemand: return member.onDemand.formatted
        case .realWorld: return member.apiSpend.formatted
        }
    }

    private var valueCaption: String {
        switch metric {
        case .included, .api: return "remaining"
        case .onDemand: return "on-demand"
        case .realWorld: return "real-world value"
        }
    }

    private var valueColor: Color {
        switch metric {
        case .included: return capacityColor(member.included.remaining)
        case .api: return capacityColor(member.api.remaining)
        case .onDemand, .realWorld: return .primary
        }
    }
}

private struct PairedQuotaBar: View {
    let segmented: Bool
    let session: Gauge
    let week: Gauge
    let core: Percent
    let outline: Percent
    let now: Date
    @Environment(\.colorScheme) private var scheme

    private var lavender: Color {
        Color(hex: scheme == .dark ? "c1acff" : "7045bf")
    }

    var body: some View {
        if segmented {
            VStack(spacing: 10) {
                HStack {
                    reading("5-hour", session, core, weekly: false)
                    Spacer(minLength: 4)
                    reading("Weekly", week, outline, weekly: true)
                }
                VStack(spacing: 3) {
                    rail(core, weekly: false)
                    rail(outline, weekly: true)
                }
                .accessibilityHidden(true)
            }
        } else {
            nested
        }
    }

    private func rail(_ percent: Percent, weekly: Bool) -> some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Color.primary.opacity(0.15)
                Group {
                    if weekly { lavender } else { RainbowBar.spectrum }
                }
                .mask(alignment: .leading) {
                    Rectangle().frame(width: proxy.size.width * CGFloat(percent.value) / 100)
                }
            }
            .mask {
                HStack(spacing: 2) {
                    ForEach(0..<20, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 1)
                    }
                }
            }
        }
        .frame(height: 8)
    }

    private var nested: some View {
        VStack(spacing: 7) {
            reading("5-hour", session, core, weekly: false)
            GeometryReader { proxy in
                ZStack {
                    Capsule().strokeBorder(Color.primary.opacity(0.15), lineWidth: 3)
                    Capsule().strokeBorder(lavender, lineWidth: 3)
                        .mask(alignment: .leading) {
                            Rectangle().frame(width: proxy.size.width * CGFloat(outline.value) / 100)
                        }
                    RainbowBar(percent: core).padding(6)
                }
            }
            .frame(height: 23)
            .accessibilityHidden(true)
            reading("Weekly", week, outline, weekly: true)
        }
    }

    private func reading(_ label: String, _ gauge: Gauge, _ percent: Percent, weekly: Bool) -> some View {
        let layout = segmented
            ? AnyLayout(VStackLayout(alignment: weekly ? .trailing : .leading, spacing: 3))
            : AnyLayout(HStackLayout(spacing: 6))
        return layout {
            HStack(spacing: 6) {
                if weekly {
                    Circle().strokeBorder(lavender, lineWidth: 2).frame(width: 10, height: 10)
                } else {
                    RainbowBar(percent: Percent(clamping: 100)).frame(width: 10, height: 10)
                }
                Text(label)
            }
            Text("\(percent.value)%")
                .font(.system(size: segmented ? 23 : 16, weight: .bold))
                .foregroundStyle(weekly ? lavender : Color(hex: CapacityTint.hex(for: percent, lightBackground: scheme == .light)))
                .accessibilityLabel("\(percent.value) percent remaining")
            if !segmented { Spacer(minLength: 2) }
            if let reset = gauge.resetsAt {
                let duration = MenuBarTitle.countdown(to: reset, now: now)
                Text(duration == "due" ? "Resetting" : "Resets in " + duration)
                    .font(.callout).foregroundStyle(.secondary)
            } else if let footnote = gauge.footnote {
                Text(footnote).font(.callout).foregroundStyle(.secondary)
            }
        }
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.85)
        .accessibilityElement(children: .combine)
    }
}

struct GaugeRow: View {
    let gauge: Gauge
    var fill: GaugeFill = .remaining
    /// Only `.used` reads it, to tick "Resets in 12d" from `resetsAt` without a refetch.
    var now = Date()

    var body: some View {
        VStack(spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(gauge.name)
                    .font(.caption)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let footnote, !footnote.isEmpty {
                    Text(footnote)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .layoutPriority(1)
                }
                Text(gauge.valueLabel)
                    .font(.caption.bold())
                    .foregroundStyle(fill == .used ? Color.primary : capacityColor(gauge.remaining))
                    .lineLimit(1)
                    .layoutPriority(2)
            }
            if let remaining = gauge.remaining {
                switch fill {
                case .remaining:
                    RainbowBar(percent: remaining).frame(height: 8)
                case .used:
                    UsedBar(used: Percent(clamping: Double(100 - remaining.value))).frame(height: 8)
                }
            }
        }
    }

    private var footnote: String? {
        if fill == .used, let resetsAt = gauge.resetsAt {
            let countdown = MenuBarTitle.countdown(to: resetsAt, now: now)
            return countdown == "due" ? "Resetting" : "Resets in " + MenuBarTitle.compactReset(countdown)
        }
        return gauge.footnote
    }
}

/// A 0→100 bar filled by the share already spent, in one calm colour (no rainbow: spending is expected).
struct UsedBar: View {
    static let fillHex = "818cf8"
    let used: Percent

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.12))
                Capsule()
                    .fill(Color(hex: Self.fillHex))
                    .frame(width: geometry.size.width * CGFloat(used.value) / 100)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("\(used.value)% used")
    }
}

struct RainbowBar: View {
    static var spectrum: LinearGradient {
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
    }

    let percent: Percent

    var body: some View {
        GeometryReader { geometry in
            let fraction = CGFloat(percent.value) / 100
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.12))
                Self.spectrum
                .frame(width: geometry.size.width)
                .mask(alignment: .leading) {
                    Capsule().frame(width: geometry.size.width * fraction)
                }
            }
        }
    }
}

func capacityColor(_ percent: Percent?) -> Color {
    guard let percent else { return .secondary }
    return Color(hex: CapacityTint.hex(for: percent))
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
