# macOS menu-bar client

Native SwiftUI/AppKit client using `NSStatusItem` and `NSPopover`. The compact menu-bar item can show either the selected personal provider's primary usage percentage and reset countdown, or today's Cursor work API valuation as a dollar amount. Clicking it opens a panel with Personal and Work.

Personal keeps Usage, Best, and Free with fixed-scale rainbow bars. Each provider has a compact eye control: the open eye marks the provider shown in the menu bar and crossed-out eyes switch to another provider. Work has Me (your Cursor work login only), Team (plan, pool, top spenders) and Copilot (the GitHub org's AI credits this month, their dollar value, seats, month total and projection; key `6`). Copilot never drives the menu-bar title. Reset countdown sits on the right of each limit row, immediately left of remaining percent. The menu-bar percentage uses the system menu-bar colour by default so it stays visible on light and dark wallpapers; **Settings** in the popover can overwrite that colour. A translucent pill sits behind the text by default (dark under light text, light under dark text) so it stays readable on busy wallpapers; turn it off with **Background behind text** in Settings. **Full window** opens `/` or `/work/cursor`. **Open provider settings…** in that panel opens `/settings`. Middle-click opens the personal dashboard.

It syncs the selected menu-bar source on startup and every 30 seconds. Personal requests a live refresh. Today's work value has its own one-minute cache and queries only the signed-in Cursor member. The full team snapshot keeps its 20-minute cache.

## Requirements

- macOS 13 or newer
- Xcode (recent SwiftUI SDKs require macro plugins absent from standalone Command Line Tools)
- Node 22 from `.nvmrc` (nvm) for the login server
- Model Usage API on `127.0.0.1:3999` (installed by default)

## Install for your own Mac

```bash
./platforms/macos/install.sh
```

The installer builds the menu-bar app into `~/Applications/Model Usage.app`, ad-hoc signs it, installs `com.lordfirehawk.modelusage.menu`, and by default also runs `install-service.sh` so the Next.js API starts at login on port **3999**.

The installer prefers `/Applications/Xcode.app` unless `DEVELOPER_DIR` is explicitly set. A failed build stops installation before replacing the installed app.

Use `--no-service` to install only the menu bar. Re-run `./platforms/macos/install-service.sh` later to add the server LaunchAgent (`com.lordfirehawk.modelusage.server`).

### Run at login

| Unit | Label | Port / binary |
|------|--------|----------------|
| API server | `com.lordfirehawk.modelusage.server` | `127.0.0.1:3999` via `scripts/serve.sh` |
| Menu bar | `com.lordfirehawk.modelusage.menu` | `~/Applications/Model Usage.app` |

Logs: `~/Library/Logs/Firehawk/model-usage-server.log`.

### Local development

`pnpm dev` listens on **3998** so it does not collide with the login agent on **3999**. Point a browser or temporary client at `http://127.0.0.1:3998` while developing. The menu-bar app always talks to `:3999`.

Public prebuilt downloads still require Developer ID signing and notarization for a warning-free Gatekeeper experience.

## Tests

```bash
swift run --package-path platforms/macos ModelUsageMenuCoreTests
```

The Command Line Tools install does not ship XCTest. These checks are a small executable against the same Core module the menu bar uses.

## Remove

```bash
./platforms/macos/uninstall.sh
```
