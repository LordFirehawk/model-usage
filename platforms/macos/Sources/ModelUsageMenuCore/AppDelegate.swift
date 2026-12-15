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
final class AppDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    private struct MenuBarPresentation: Equatable {
        let title: MenuBarTitle
        let ink: MenuBarInk
        let backdrop: MenuBarBackdrop?
        let height: CGFloat
    }

    private let session = Session(client: LoopbackClient(base: URL(string: "http://127.0.0.1:3999")!))
    private(set) var statusItem: NSStatusItem?
    let popover = NSPopover()
    private var titleSink: AnyCancellable?
    private var outsideClickMonitor: Any?
    private var lastPresentation: MenuBarPresentation?
    private var appearanceObservation: NSKeyValueObservation?

    func applicationDidFinishLaunching(_ notification: Notification) {
        popover.behavior = .transient
        popover.delegate = self
        popover.animates = true
        popover.contentSize = NSSize(width: PopoverSize.width, height: PopoverSize.height)
        popover.contentViewController = NSHostingController(rootView: PopoverView(session: session))

        let feeds = Publishers.CombineLatest3(session.personal.$state, session.work.$state, session.workDailyValue.$state)
        let settings = Publishers.CombineLatest4(session.$menuBarSource, session.$menuBarInk, session.$now, session.$pendingMenuBarPins)
        titleSink = Publishers.CombineLatest3(feeds, settings, session.$menuBarBackdrop)
            .sink { [weak self] feeds, settings, backdrop in
                guard let self else { return }
                let (personal, work, daily) = feeds
                let (source, ink, now, pendingPins) = settings
                let pins = pendingPins ?? personal.value?.menuBarPins
                let titles = pins.map { pins in
                    pins.map { MenuBarTitle(pin: $0, personal: personal, work: work, daily: daily, now: now) }
                } ?? [source == .personal ? MenuBarTitle(personal) : MenuBarTitle(work: daily)]
                self.applyMenuBars(titles, ink: ink, showsBackdrop: backdrop)
            }
        session.startBackgroundSync()
    }

    func applicationWillTerminate(_ notification: Notification) {
        session.stopBackgroundSync()
        removeOutsideClickMonitor()
        popover.performClose(nil)
        if let statusItem { NSStatusBar.system.removeStatusItem(statusItem) }
        statusItem = nil
        lastPresentation = nil
    }

    func applicationDidResignActive(_ notification: Notification) {
        popover.performClose(nil)
    }

    func popoverDidShow(_ notification: Notification) {
        guard outsideClickMonitor == nil else { return }
        outsideClickMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        ) { [weak self] _ in
            self?.popover.performClose(nil)
        }
    }

    func popoverDidClose(_ notification: Notification) {
        removeOutsideClickMonitor()
    }

    private func removeOutsideClickMonitor() {
        if let outsideClickMonitor { NSEvent.removeMonitor(outsideClickMonitor) }
        outsideClickMonitor = nil
    }

    @objc private func statusItemClicked(_ sender: NSStatusBarButton) {
        if let event = NSApp.currentEvent,
           event.type == .otherMouseUp || event.buttonNumber == 2 {
            session.open(.dashboard)
            return
        }
        togglePopover(from: sender)
    }

    func applyMenuBars(_ titles: [MenuBarTitle]) {
        applyMenuBars(titles, ink: session.menuBarInk, showsBackdrop: session.menuBarBackdrop)
    }

    private func applyMenuBars(_ titles: [MenuBarTitle], ink: MenuBarInk, showsBackdrop: Bool) {
        if statusItem == nil {
            let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            item.button?.target = self
            item.button?.action = #selector(statusItemClicked(_:))
            item.button?.sendAction(on: [.leftMouseUp, .otherMouseUp])
            item.button?.imagePosition = .imageOnly
            item.button?.imageScaling = .scaleNone
            // The menu bar flips between light and dark text as the wallpaper changes; redraw the backdrop then.
            appearanceObservation = item.button?.observe(\.effectiveAppearance) { [weak self] _, _ in
                Task { @MainActor in
                    guard let self, let item = self.statusItem, let presentation = self.lastPresentation,
                          presentation.backdrop != nil else { return }
                    self.applyMenuBar(presentation.title, ink: presentation.ink, showsBackdrop: true, to: item)
                }
            }
            statusItem = item
        }
        guard let statusItem else { return }
        applyMenuBar(MenuBarTitle.combined(titles), ink: ink, showsBackdrop: showsBackdrop, to: statusItem)
    }

    private func applyMenuBar(_ title: MenuBarTitle, ink menuBarInk: MenuBarInk, showsBackdrop: Bool, to item: NSStatusItem) {
        guard let button = item.button else { return }
        let height = NSStatusBar.system.thickness
        let backdrop = showsBackdrop ? MenuBarBackdrop(appearance: button.effectiveAppearance) : nil
        let presentation = MenuBarPresentation(title: title, ink: menuBarInk, backdrop: backdrop, height: height)
        guard presentation != lastPresentation else { return }
        lastPresentation = presentation

        let display = MenuBarDisplay(title: title, height: height)
        let ink: NSColor?
        switch menuBarInk {
        case .automatic: ink = nil
        case .custom(let hex): ink = nsColor(hex: hex)
        }
        button.toolTip = title.tooltip
        button.setAccessibilityLabel(title.tooltip)
        item.length = display.size.width + 4
        button.image = display.image(providerID: title.providerID, ink: ink, backdrop: backdrop)
        button.contentTintColor = ink
    }

    private func togglePopover(from button: NSStatusBarButton) {
        if popover.isShown {
            popover.performClose(nil)
        } else {
            session.popoverDidOpen()
            NSApp.activate(ignoringOtherApps: true)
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
