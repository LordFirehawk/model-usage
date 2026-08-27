# macOS menu-bar client

Native SwiftUI/AppKit client using `NSStatusItem` and `NSPopover`. The menu bar shows the selected provider's five-hour percentage and reset countdown; clicking it opens Usage, Best, and Free tabs with fixed-scale rainbow bars. It live-syncs providers on startup and every 30 seconds, skipping overlapping syncs.

## Requirements

- macOS 13 or newer
- Xcode Command Line Tools
- Model Usage listening on `127.0.0.1:3999`

## Install for your own Mac

```bash
./platforms/macos/install.sh
```

The installer builds locally, creates `~/Applications/Model Usage.app`, applies ad-hoc signing, and installs a per-user LaunchAgent. No paid Apple developer membership is required for this local build.

Public prebuilt downloads still require Developer ID signing and notarization for a warning-free Gatekeeper experience.

## Remove

```bash
./platforms/macos/uninstall.sh
```
