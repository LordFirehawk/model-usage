# Electron tray client

Optional universal fallback for Windows, macOS, Ubuntu, and other Linux desktops. It reuses one hardened HTML/CSS renderer while the primary clients under `platforms/` use native platform APIs.

The tray icon displays the selected provider's five-hour percentage; its menu-bar title, tooltip, and panel include the reset countdown when available. Clicking opens an anchored Usage/Best/Free panel with the same fixed-scale rainbow bars. It live-syncs providers on startup and every 30 seconds, skipping overlapping syncs.

## Development

```bash
pnpm install
pnpm --filter model-usage-electron dev
```

Model Usage must already be listening on `127.0.0.1:3999`.

## Build installers

```bash
pnpm --filter model-usage-electron dist
```

`electron-builder` targets AppImage/deb, NSIS, and dmg/zip. Build each target on its native operating system. The macOS configuration deliberately uses unsigned local builds (`identity: null`); public downloads should add Developer ID signing and notarization. Windows public downloads should add Authenticode signing to avoid SmartScreen warnings.

The BrowserWindow uses context isolation, sandboxing, a preload allowlist, and a restrictive content security policy. API requests are performed in the main process rather than exposing arbitrary network access to the renderer.
