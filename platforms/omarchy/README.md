# Omarchy bar client

Native Quickshell panel for Model Usage. It displays the selected machine provider's five-hour capacity and reset countdown in the bar, then opens the full rainbow usage, ranking, and free-model panel.

## Install

Start Model Usage on `127.0.0.1:3999`, then run:

```bash
./platforms/omarchy/install.sh
```

Optional Omarchy placement arguments are passed through:

```bash
./platforms/omarchy/install.sh --after lordfirehawk.focus
```

The plugin consumes the versioned `GET /api/tray` contract. It live-syncs providers on startup and every 30 seconds, skipping overlapping syncs. In `system` preference mode, the API follows `~/.config/omarchy/defaults/agent`; fixed preferences can be written with `PUT /api/tray`.

## Controls

- Left click: open/close panel
- Right click: live refresh
- Middle click: open full dashboard
- `1`/`2`/`3`: Usage/Best/Free
- `R`: refresh
- `O`: open dashboard

## Remove

```bash
./platforms/omarchy/uninstall.sh
```
