import AppKit
import Combine
import SwiftUI

@MainActor
public func startModelUsageMenu() {
    let application = NSApplication.shared
    let delegate = AppDelegate()
    AppDelegateBox.shared.delegate = delegate
    application.delegate = delegate
    application.setActivationPolicy(.accessory)
    application.run()
}

private final class AppDelegateBox {
    static let shared = AppDelegateBox()
    var delegate: AppDelegate?
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let session = Session(client: LoopbackClient(base: URL(string: "http://127.0.0.1:3999")!))
    private var statusItem: NSStatusItem!
    private let popover = NSPopover()
    private var titleSink: AnyCancellable?

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            let image = ProviderIcon.fallback()
            button.image = image
            button.imagePosition = .imageLeading
            button.alignment = .left
            button.title = "—"
            button.target = self
            button.action = #selector(statusItemClicked)
            button.sendAction(on: [.leftMouseUp, .otherMouseUp])
        }

        popover.behavior = .transient
        popover.animates = true
        popover.contentSize = NSSize(width: 480, height: 690)
        popover.contentViewController = NSHostingController(rootView: PopoverView(session: session))

        let titleValues = Publishers.CombineLatest3(
            session.personal.$state,
            session.workDailyValue.$state,
            session.$menuBarSource
        )
        titleSink = Publishers.CombineLatest(titleValues, session.$menuBarInk)
            .sink { [weak self] values, _ in
                let (personal, work, source) = values
                let title = source == .personal ? MenuBarTitle(personal) : MenuBarTitle(work: work)
                self?.applyMenuBar(title)
            }
        session.startBackgroundSync()
    }

    func applicationWillTerminate(_ notification: Notification) {
        session.stopBackgroundSync()
    }

    @objc private func statusItemClicked() {
        guard let event = NSApp.currentEvent else { return }
        if event.type == .otherMouseUp || event.buttonNumber == 2 {
            session.open(.dashboard)
            return
        }
        togglePopover()
    }

    private func applyMenuBar(_ title: MenuBarTitle) {
        guard let button = statusItem.button else { return }
        let font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
        button.font = font
        button.toolTip = title.tooltip
        let symbol = ProviderIcon.image(for: title.providerID)

        switch session.menuBarInk {
        case .automatic:
            button.attributedTitle = NSAttributedString(string: "")
            button.title = title.title
            symbol?.isTemplate = true
            button.image = symbol
            button.contentTintColor = nil
        case .custom(let hex):
            let color = nsColor(hex: hex)
            button.attributedTitle = NSAttributedString(
                string: title.title,
                attributes: [
                    .foregroundColor: color,
                    .font: font,
                ]
            )
            let tinted = ProviderIcon.tint(symbol, with: color)
            button.image = tinted
            button.contentTintColor = color
        }
    }

    private func togglePopover() {
        guard let button = statusItem.button else { return }
        if popover.isShown {
            popover.performClose(nil)
        } else {
            session.popoverDidOpen()
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            popover.contentViewController?.view.window?.makeKey()
        }
    }
}

private func nsColor(hex: String) -> NSColor {
    let value = UInt64(hex, radix: 16) ?? 0xffffff
    return NSColor(
        srgbRed: CGFloat((value >> 16) & 0xff) / 255,
        green: CGFloat((value >> 8) & 0xff) / 255,
        blue: CGFloat(value & 0xff) / 255,
        alpha: 1
    )
}
