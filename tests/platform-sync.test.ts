import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const clients = [
  {
    name: "Omarchy",
    paths: ["platforms/omarchy/plugin/Panel.qml"],
    required: [
      "interval: 30 * 1000",
      "onTriggered: root.refreshUsage()",
      "fetchProcess.running || refreshProcess.running",
      "barResetDescription",
    ],
  },
  {
    name: "Ubuntu GNOME",
    paths: ["platforms/ubuntu-gnome/model-usage@lordfirehawk/extension.js"],
    required: [
      "const SYNC_SECONDS = 30;",
      "this.refresh(true);",
      "if (this._refreshing)",
      "selected?.resetDescription",
    ],
  },
  {
    name: "Windows",
    paths: [
      "platforms/windows/App.xaml.cs",
      "platforms/windows/MainWindow.xaml.cs",
      "platforms/windows/Models.cs",
    ],
    required: [
      "TimeSpan.FromSeconds(30)",
      "LoadUsageAsync(live: true)",
      "if (_loading) return;",
      "ResetDescription",
    ],
  },
  {
    name: "macOS",
    paths: [
      "platforms/macos/Sources/ModelUsageMenuCore/Session.swift",
      "platforms/macos/Sources/ModelUsageMenuCore/Loopback.swift",
    ],
    required: [
      "withTimeInterval: 30",
      "personal.load(.live)",
      "?live=1",
      "guard inFlight.insert(mode).inserted else { return }",
      "resetDescription",
    ],
  },
  {
    name: "Electron",
    paths: ["platforms/electron/main.js", "platforms/electron/renderer.js"],
    required: [
      "setInterval(() => refresh(true), 30_000)",
      "if (refreshInFlight) return refreshInFlight;",
      "resetDescription",
    ],
  },
] as const;

describe("platform client automatic sync", () => {
  for (const client of clients) {
    it(`${client.name} live-syncs every 30 seconds without overlapping`, () => {
      const source = client.paths
        .map((path) => readFileSync(join(process.cwd(), path), "utf8"))
        .join("\n");
      for (const fragment of client.required) {
        expect(source).toContain(fragment);
      }
    });
  }
});
