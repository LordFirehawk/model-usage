const headline = document.querySelector("#headline");
const errorBox = document.querySelector("#error");
const usagePanel = document.querySelector("#usage");
const bestPanel = document.querySelector("#best");
const freePanel = document.querySelector("#free");
const refreshButton = document.querySelector("#refresh");

for (const button of document.querySelectorAll(".tabs button")) {
  button.addEventListener("click", () => selectTab(button.dataset.tab));
}
document.querySelector("#open").addEventListener("click", () => window.modelUsage.openDashboard());
document.querySelector("#dashboard").addEventListener("click", () => window.modelUsage.openDashboard());
document.querySelector("#history").addEventListener("click", () => window.modelUsage.openHistory());
refreshButton.addEventListener("click", async () => {
  refreshButton.disabled = true;
  try { render(await window.modelUsage.refresh()); }
  finally { refreshButton.disabled = false; }
});

window.modelUsage.onUpdated(render);
window.modelUsage.onError(showError);
window.modelUsage.get().then(render);

function selectTab(name) {
  for (const button of document.querySelectorAll(".tabs button"))
    button.classList.toggle("selected", button.dataset.tab === name);
  for (const panel of document.querySelectorAll(".tab-panel"))
    panel.classList.toggle("hidden", panel.id !== name);
}

function render(next) {
  if (!next || next.error && !next.schemaVersion) {
    showError(next?.error || "Model Usage unavailable");
    return;
  }
  errorBox.classList.add("hidden");
  const selected = next.selectedWindow;
  const resetSuffix = selected?.resetDescription
    ? ` · resets in ${selected.resetDescription}`
    : "";
  headline.textContent = selected
    ? `${next.selectedProviderName} · ${Math.round(selected.remainingPercent)}% five-hour remaining${resetSuffix}`
    : `${next.selectedProviderName} unavailable`;
  usagePanel.innerHTML = next.providers.map(providerTemplate).join("");
  bestPanel.innerHTML = next.ranking.map((item, index) => rankingTemplate(item, index)).join("");
  freePanel.innerHTML = next.freeModels.length
    ? next.freeModels.map(freeTemplate).join("")
    : `<p class="meta">No free-model snapshot available.</p>`;
}

function providerTemplate(provider) {
  const limits = provider.limits.map(limitTemplate).join("");
  return `<article class="provider">
    <div class="provider-head">
      <h2>${escapeHtml(provider.displayName)}</h2>
      <span class="status ${provider.available ? "connected" : "unavailable"}">${provider.available ? "CONNECTED" : "UNAVAILABLE"}</span>
    </div>
    ${provider.plan ? `<p class="plan">${escapeHtml(provider.plan)}</p>` : ""}
    ${provider.error ? `<p class="provider-error">${escapeHtml(provider.error)}</p>` : ""}
    ${limits}
    <div class="meta" style="text-align:right">Updated ${escapeHtml(formatTime(provider.lastUpdated))}</div>
  </article>`;
}

function limitTemplate(limit) {
  const percent = limit.remainingPercent;
  const bar = percent === null ? "" : `<div class="track"><div class="fill" style="width:${clamp(percent)}%;background-size:${10000 / Math.max(1, clamp(percent))}% 100%"></div></div>`;
  return `<div class="limit">
    <div class="limit-labels"><span>${escapeHtml(limit.name)}</span><span class="limit-value" style="color:${capacityColor(percent)}">${escapeHtml(limit.valueLabel)}</span></div>
    ${bar}
    ${limit.resetDescription ? `<div class="reset">Reset ${escapeHtml(limit.resetDescription)}</div>` : ""}
  </div>`;
}

function rankingTemplate(item, index) {
  const score = item.available ? `${Math.round(item.score)}%` : "n/a";
  return `<article class="ranking-row">
    <div class="ranking-name"><strong>${index + 1} · ${escapeHtml(item.displayName)}</strong><span>${escapeHtml(item.bottleneckLimitName || "Unavailable")}</span></div>
    <div class="ranking-score" style="color:${capacityColor(item.available ? item.score : null)}">${score}</div>
  </article>`;
}

function freeTemplate(model) {
  return `<article class="free-row">
    <div class="free-name"><strong>${escapeHtml(model.displayName)}</strong><span>${escapeHtml(model.id)}</span></div>
    <div class="free-badge">${escapeHtml(model.note || "FREE")}</div>
  </article>`;
}

function showError(message) {
  headline.textContent = "Dashboard unavailable";
  errorBox.textContent = message;
  errorBox.classList.remove("hidden");
}

function capacityColor(percent) {
  if (percent === null || !Number.isFinite(Number(percent))) return "#94a3b8";
  if (percent >= 80) return "#38bdf8";
  if (percent >= 60) return "#34d399";
  if (percent >= 40) return "#facc15";
  if (percent >= 20) return "#fb923c";
  return "#fb7185";
}

function clamp(value) { return Math.max(0, Math.min(100, Number(value) || 0)); }
function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "Never") : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[character]);
}
