const { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, shell, Tray } = require("electron");
const path = require("node:path");

const API_BASE = "http://127.0.0.1:3999";
let tray = null;
let panel = null;
let polling = null;
let latest = null;
let refreshInFlight = null;

if (!app.requestSingleInstanceLock()) app.quit();

app.on("second-instance", () => showPanel());
app.whenReady().then(() => {
  if (process.platform === "win32") app.setAppUserModelId("com.lordfirehawk.modelusage.electron");
  createPanel();
  createTray();
  refresh(true);
  polling = setInterval(() => refresh(true), 30_000);
});

app.on("window-all-closed", event => event.preventDefault?.());
app.on("before-quit", () => {
  if (polling) clearInterval(polling);
});

function createPanel() {
  panel = new BrowserWindow({
    width: 500,
    height: 700,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: "#0b1020",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  panel.loadFile(path.join(__dirname, "index.html"));
  panel.on("blur", () => panel.hide());
}

function createTray() {
  tray = new Tray(percentIcon(null));
  tray.setToolTip("Model Usage — loading");
  tray.on("click", togglePanel);
  tray.on("right-click", () => {
    const menu = Menu.buildFromTemplate([
      { label: "Open panel", click: showPanel },
      { label: "Refresh providers", click: () => refresh(true) },
      { label: "Open full dashboard", click: () => shell.openExternal(API_BASE) },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]);
    tray.popUpContextMenu(menu);
  });
}

function refresh(live) {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = performRefresh(live).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function performRefresh(live) {
  try {
    const response = await fetch(`${API_BASE}/api/tray${live ? "?live=1" : ""}`, {
      signal: AbortSignal.timeout(live ? 90_000 : 15_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (payload.schemaVersion !== 1) throw new Error("Unsupported tray schema");
    latest = payload;
    updateTray(payload);
    panel?.webContents.send("tray:updated", payload);
    return payload;
  } catch (error) {
    latest = null;
    updateTray(null);
    const failure = { error: `Start Model Usage on port 3999. ${error.message}` };
    panel?.webContents.send("tray:error", failure.error);
    return failure;
  }
}

function updateTray(payload) {
  const window = payload?.selectedWindow;
  const percent = window?.remainingPercent ?? null;
  const resetSuffix = window?.resetDescription ? ` · ${window.resetDescription}` : "";
  const resetTooltip = window?.resetDescription
    ? ` · resets in ${window.resetDescription}`
    : "";
  tray?.setImage(percentIcon(percent));
  if (process.platform === "darwin")
    tray?.setTitle(percent === null ? "n/a" : `${Math.round(percent)}%${resetSuffix}`);
  tray?.setToolTip(
    percent === null
      ? "Model Usage unavailable"
      : `${payload.selectedProviderName} — ${Math.round(percent)}% five-hour remaining${resetTooltip}`,
  );
}

function togglePanel() {
  if (panel?.isVisible()) panel.hide();
  else showPanel();
}

function showPanel() {
  if (!panel || !tray) return;
  positionPanel();
  panel.show();
  panel.focus();
  refresh(false);
}

function positionPanel() {
  const trayBounds = tray.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: Math.round(trayBounds.x + trayBounds.width / 2),
    y: Math.round(trayBounds.y + trayBounds.height / 2),
  });
  const work = display.workArea;
  const [width, height] = panel.getSize();
  let x = Math.round(trayBounds.x + trayBounds.width / 2 - width / 2);
  let y;
  if (trayBounds.y < work.y + work.height / 2) y = trayBounds.y + trayBounds.height + 8;
  else y = trayBounds.y - height - 8;
  x = Math.max(work.x + 8, Math.min(x, work.x + work.width - width - 8));
  y = Math.max(work.y + 8, Math.min(y, work.y + work.height - height - 8));
  panel.setPosition(x, y, false);
}

function percentIcon(percent) {
  const value = percent === null ? "—" : String(Math.round(percent));
  const color = capacityColor(percent);
  const fontSize = value.length >= 3 ? 22 : 27;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
    <circle cx="32" cy="32" r="28" fill="#0f172a" stroke="${color}" stroke-width="4"/>
    <text x="30" y="39" text-anchor="middle" font-family="sans-serif" font-size="${fontSize}" font-weight="700" fill="${color}">${value}</text>
    ${percent === null ? "" : `<text x="50" y="42" font-family="sans-serif" font-size="10" font-weight="700" fill="${color}">%</text>`}
  </svg>`;
  const image = nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
  return image.resize({ width: process.platform === "darwin" ? 18 : 22, height: process.platform === "darwin" ? 18 : 22 });
}

function capacityColor(percent) {
  if (percent === null || !Number.isFinite(Number(percent))) return "#94a3b8";
  if (percent >= 80) return "#38bdf8";
  if (percent >= 60) return "#34d399";
  if (percent >= 40) return "#facc15";
  if (percent >= 20) return "#fb923c";
  return "#fb7185";
}

ipcMain.handle("tray:get", () => latest || refresh(false));
ipcMain.handle("tray:refresh", () => refresh(true));
ipcMain.handle("tray:open-dashboard", () => shell.openExternal(API_BASE));
ipcMain.handle("tray:open-history", () => shell.openExternal(`${API_BASE}/history`));
