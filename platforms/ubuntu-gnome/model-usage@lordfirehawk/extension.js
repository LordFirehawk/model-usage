import Cairo from "cairo";
import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Soup from "gi://Soup?version=3.0";
import St from "gi://St";

import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

const API_URL = "http://127.0.0.1:3999/api/tray";
const SYNC_SECONDS = 30;
const RAINBOW = [
  [0.00, "#ef4444"], [0.18, "#ef4444"],
  [0.22, "#f97316"], [0.38, "#f97316"],
  [0.42, "#eab308"], [0.58, "#eab308"],
  [0.62, "#10b981"], [0.78, "#10b981"],
  [0.82, "#3b82f6"], [1.00, "#3b82f6"],
];

const RainbowBar = GObject.registerClass(
class RainbowBar extends St.DrawingArea {
  _init(percent) {
    super._init({ style_class: "model-usage-rainbow", x_expand: true });
    this._percent = clampPercent(percent);
    this.connect("repaint", () => this._draw());
  }

  set percent(value) {
    this._percent = clampPercent(value);
    this.queue_repaint();
  }

  _draw() {
    const cr = this.get_context();
    const [width, height] = this.get_surface_size();
    if (width <= 0 || height <= 0)
      return;

    roundedRect(cr, 0, 0, width, height, height / 2);
    cr.setSourceRGBA(1, 1, 1, 0.12);
    cr.fill();

    const reveal = width * this._percent / 100;
    if (reveal <= 0)
      return;

    cr.save();
    roundedRect(cr, 0, 0, reveal, height, height / 2);
    cr.clip();
    const gradient = new Cairo.LinearGradient(0, 0, width, 0);
    for (const [position, color] of RAINBOW) {
      const [r, g, b] = rgb(color);
      gradient.addColorStopRGBA(position, r, g, b, 1);
    }
    cr.rectangle(0, 0, width, height);
    cr.setSource(gradient);
    cr.fill();
    cr.restore();
  }
});

class ModelUsageIndicator extends PanelMenu.Button {
  constructor() {
    super(0, "Model Usage", false);
    this._destroyed = false;
    this._refreshing = false;
    this._session = new Soup.Session({ timeout: 90 });

    const box = new St.BoxLayout({ style_class: "panel-status-menu-box" });
    this._icon = new St.Icon({
      icon_name: "utilities-system-monitor-symbolic",
      style_class: "system-status-icon",
    });
    this._label = new St.Label({
      text: "—",
      y_align: Clutter.ActorAlign.CENTER,
    });
    box.add_child(this._icon);
    box.add_child(this._label);
    this.add_child(box);
    this.menu.box.add_style_class_name("model-usage-panel");

    this.menu.connect("open-state-changed", (_menu, open) => {
      if (open)
        this.refresh(false);
    });
    this.refresh(true);
    this._timer = GLib.timeout_add_seconds(
      GLib.PRIORITY_DEFAULT,
      SYNC_SECONDS,
      () => {
        this.refresh(true);
        return GLib.SOURCE_CONTINUE;
      },
    );
  }

  refresh(live) {
    if (this._refreshing)
      return;
    this._refreshing = true;
    const uri = `${API_URL}${live ? "?live=1" : ""}`;
    const message = Soup.Message.new("GET", uri);
    this._session.send_and_read_async(
      message,
      GLib.PRIORITY_DEFAULT,
      null,
      (session, result) => {
        this._refreshing = false;
        if (this._destroyed)
          return;
        try {
          const bytes = session.send_and_read_finish(result);
          if (message.get_status() < 200 || message.get_status() >= 300)
            throw new Error(`HTTP ${message.get_status()}`);
          const payload = JSON.parse(new TextDecoder().decode(bytes.get_data()));
          this._render(payload);
        } catch (error) {
          console.error(`Model Usage: ${error}`);
          this._label.text = "—";
          this._renderOffline();
        }
      },
    );
  }

  _render(payload) {
    const selected = payload.selectedWindow;
    const reset = selected?.resetDescription;
    const resetSuffix = reset ? ` · ${reset}` : "";
    this._label.text = selected
      ? `${Math.round(selected.remainingPercent)}%${resetSuffix}`
      : "n/a";
    this.menu.removeAll();

    const heading = new PopupMenu.PopupMenuItem(
      `${payload.selectedProviderName} · ${selected
        ? `${Math.round(selected.remainingPercent)}% five-hour${reset ? ` · resets in ${reset}` : ""}`
        : "unavailable"}`,
      { reactive: false },
    );
    heading.label.add_style_class_name("model-usage-panel-header");
    this.menu.addMenuItem(heading);
    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    for (const provider of payload.providers ?? [])
      this.menu.addMenuItem(this._providerItem(provider));

    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const refresh = new PopupMenu.PopupMenuItem("Refresh all providers");
    refresh.connect("activate", () => this.refresh(true));
    this.menu.addMenuItem(refresh);

    const dashboard = new PopupMenu.PopupMenuItem("Open full dashboard");
    dashboard.connect("activate", () => {
      Gio.AppInfo.launch_default_for_uri("http://127.0.0.1:3999", null);
    });
    this.menu.addMenuItem(dashboard);
  }

  _providerItem(provider) {
    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
    const content = new St.BoxLayout({
      vertical: true,
      x_expand: true,
      style_class: "model-usage-provider",
    });

    const header = new St.BoxLayout({ x_expand: true });
    const title = new St.Label({
      text: provider.displayName,
      x_expand: true,
      style_class: "model-usage-provider-title",
    });
    const status = new St.Label({
      text: provider.available ? "CONNECTED" : "UNAVAILABLE",
      style_class: provider.available
        ? "model-usage-connected"
        : "model-usage-unavailable",
    });
    header.add_child(title);
    header.add_child(status);
    content.add_child(header);

    if (provider.plan)
      content.add_child(new St.Label({ text: provider.plan, style_class: "model-usage-meta" }));
    if (provider.error)
      content.add_child(new St.Label({ text: provider.error, style_class: "model-usage-error" }));

    for (const limit of provider.limits ?? []) {
      const row = new St.BoxLayout({ vertical: true, x_expand: true, style_class: "model-usage-limit-row" });
      const labels = new St.BoxLayout({ x_expand: true });
      labels.add_child(new St.Label({ text: limit.name, x_expand: true }));
      labels.add_child(new St.Label({ text: limit.valueLabel, style_class: "model-usage-value" }));
      row.add_child(labels);
      if (limit.remainingPercent !== null)
        row.add_child(new RainbowBar(limit.remainingPercent));
      if (limit.resetDescription)
        row.add_child(new St.Label({
          text: `Reset ${limit.resetDescription}`,
          x_align: Clutter.ActorAlign.END,
          style_class: "model-usage-reset",
        }));
      content.add_child(row);
    }

    item.add_child(content);
    return item;
  }

  _renderOffline() {
    this.menu.removeAll();
    const item = new PopupMenu.PopupMenuItem(
      "Start Model Usage on 127.0.0.1:3999",
      { reactive: false },
    );
    this.menu.addMenuItem(item);
  }

  destroy() {
    this._destroyed = true;
    if (this._timer) {
      GLib.source_remove(this._timer);
      this._timer = 0;
    }
    this._session.abort();
    super.destroy();
  }
}

export default class ModelUsageExtension extends Extension {
  enable() {
    this._indicator = new ModelUsageIndicator();
    Main.panel.addToStatusArea(this.uuid, this._indicator);
  }

  disable() {
    this._indicator?.destroy();
    this._indicator = null;
  }
}

function clampPercent(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : 0;
}

function rgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

function roundedRect(cr, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  cr.newSubPath();
  cr.arc(x + width - r, y + r, r, -Math.PI / 2, 0);
  cr.arc(x + width - r, y + height - r, r, 0, Math.PI / 2);
  cr.arc(x + r, y + height - r, r, Math.PI / 2, Math.PI);
  cr.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  cr.closePath();
}
