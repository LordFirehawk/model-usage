# Windows system-tray client

Native .NET 8 WPF/Win32 client. It paints the selected provider's five-hour percentage into the Windows notification-area icon and includes the reset countdown in tray/panel text. It opens a borderless popup above the taskbar with fixed-scale rainbow bars.

## Requirements

- Windows 10 or 11
- .NET 8 SDK to build
- Model Usage listening on `127.0.0.1:3999`

## Install

From PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\platforms\windows\install.ps1
```

The script publishes a self-contained executable to `%LOCALAPPDATA%\ModelUsage`, creates a Startup shortcut, and launches it. Use `-Runtime win-arm64` on Windows ARM.

## Behavior

- Left-click percentage icon: toggle popup
- Right-click: dashboard/quit menu
- Refresh button: `GET /api/tray?live=1`
- Automatic live provider sync: on startup and every 30 seconds (overlapping syncs are skipped)

## Remove

```powershell
.\platforms\windows\uninstall.ps1
```
