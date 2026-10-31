# Platform clients

Each client is a thin native renderer of `http://127.0.0.1:3999/api/tray`. Collection, credentials, SQLite, default-provider resolution, and five-hour window selection remain in the local Model Usage service.

On macOS, the menu-bar shell and the `:3999` service each have their own LaunchAgent. Install both with `platforms/macos/install.sh` (service on by default; `--no-service` skips it). Linux/Omarchy and Windows clients still expect you to start the same service yourself until their autostart adapters land.

- [`omarchy`](omarchy/README.md) — Quickshell/QML bar panel
- [`ubuntu-gnome`](ubuntu-gnome/README.md) — GNOME Shell top-bar extension
- [`windows`](windows/README.md) — WPF/Win32 system tray
- [`macos`](macos/README.md) — SwiftUI/AppKit menu bar
- [`electron`](electron/README.md) — optional cross-platform fallback

Native clients intentionally do not read provider credentials. They can be replaced or upgraded independently without changing the collector.
