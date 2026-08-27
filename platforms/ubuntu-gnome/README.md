# Ubuntu GNOME top-bar client

A native GNOME Shell extension that adds the selected provider's five-hour percentage and reset countdown to the top bar. Clicking it opens provider cards with the same fixed-scale rainbow capacity bars as the web dashboard. It live-syncs providers on startup and every 30 seconds, skipping overlapping syncs.

## Requirements

- Ubuntu GNOME with GNOME Shell 45–49
- `gnome-extensions` (`sudo apt install gnome-shell-extensions`)
- Model Usage listening on `127.0.0.1:3999`

## Install

```bash
./platforms/ubuntu-gnome/install.sh
```

On Wayland, log out and back in after first installation if GNOME does not load the extension immediately. Inspect extension errors with:

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell
```

## Remove

```bash
./platforms/ubuntu-gnome/uninstall.sh
```

This is intentionally a GNOME Shell extension rather than a legacy tray icon, which gives Ubuntu the same top-bar anchored panel behavior as Omarchy.
