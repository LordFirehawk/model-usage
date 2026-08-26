.pragma library

var providerOrder = ["codex", "claude", "antigravity", "cursor"]

function emptyPayload() {
  return {
    schemaVersion: 1,
    selectedProvider: "codex",
    selectedProviderName: "Codex",
    selectedWindow: null,
    providers: [],
    ranking: [],
    freeModels: [],
    refreshedAt: ""
  }
}

function parsePayload(text) {
  try {
    var parsed = JSON.parse(String(text || ""))
    if (!parsed || parsed.schemaVersion !== 1
        || !Array.isArray(parsed.providers) || !Array.isArray(parsed.ranking))
      return null
    return parsed
  } catch (error) {
    return null
  }
}

function clampPercent(value) {
  var number = Number(value)
  if (!isFinite(number)) return -1
  return Math.max(0, Math.min(100, number))
}

function roundPercent(value) {
  var percent = clampPercent(value)
  return percent < 0 ? -1 : Math.round(percent)
}

function remainingPercent(limit) {
  if (!limit || limit.remainingPercent === undefined || limit.remainingPercent === null)
    return -1
  return clampPercent(limit.remainingPercent)
}

function orderedProviders(providers) {
  var source = Array.isArray(providers) ? providers.slice() : []
  source.sort(function(a, b) {
    var ai = providerOrder.indexOf(String(a && a.id || ""))
    var bi = providerOrder.indexOf(String(b && b.id || ""))
    if (ai < 0) ai = 999
    if (bi < 0) bi = 999
    return ai - bi
  })
  return source
}

function availableRanking(ranking) {
  if (!Array.isArray(ranking)) return []
  return ranking.filter(function(item) {
    return item && item.available === true && Number(item.score) >= 0
  })
}

function bestScore(ranking) {
  var available = availableRanking(ranking)
  return available.length > 0 ? Math.round(clampPercent(available[0].score)) : -1
}

function bottleneckScore(ranking) {
  var available = availableRanking(ranking)
  if (available.length === 0) return -1
  var score = 100
  for (var i = 0; i < available.length; i++)
    score = Math.min(score, clampPercent(available[i].score))
  return Math.round(score)
}

function formatLimitValue(limit) {
  if (!limit) return "—"
  if (limit.valueLabel !== undefined && limit.valueLabel !== null)
    return String(limit.valueLabel)
  var remaining = remainingPercent(limit)
  return remaining >= 0 ? Math.round(remaining) + "% remaining" : "—"
}

function formatUpdated(iso) {
  if (!iso) return "Never"
  var date = new Date(String(iso))
  if (isNaN(date.getTime())) return String(iso)
  return Qt.formatDateTime(date, "ddd HH:mm")
}

function freeModels(payload) {
  return payload && Array.isArray(payload.freeModels) ? payload.freeModels : []
}
