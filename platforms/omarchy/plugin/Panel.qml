import QtQuick
import QtQuick.Controls as QQC
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Ui
import "UsageModel.js" as UsageModel

Panel {
  id: root
  moduleName: "lordfirehawk.model-usage"
  ipcTarget: "lordfirehawk.model-usage"
  manageIpc: false

  readonly property color foreground: bar ? bar.foreground : Color.foreground
  readonly property color dim: Qt.darker(foreground, 1.48)
  readonly property color faint: Qt.darker(foreground, 1.9)
  readonly property color accent: Color.accent
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property string apiBase: "http://127.0.0.1:3999"

  property var payload: UsageModel.emptyPayload()
  property bool serverOnline: false
  property bool loading: false
  property int activeTab: 0
  property double lastLoadedMs: 0
  property string statusMessage: "Waiting for local dashboard"

  readonly property var usages: UsageModel.orderedProviders(payload.providers || [])
  readonly property var ranking: payload.ranking || []
  readonly property var availableRanking: UsageModel.availableRanking(ranking)
  readonly property var freeModels: UsageModel.freeModels(payload)
  readonly property int bestScore: UsageModel.bestScore(ranking)
  readonly property int bottleneckScore: UsageModel.bottleneckScore(ranking)
  readonly property string barProvider: payload.selectedProvider || "codex"
  readonly property int barScore: payload.selectedWindow
    ? UsageModel.roundPercent(payload.selectedWindow.remainingPercent) : -1
  readonly property string barProviderName: payload.selectedProviderName || barProvider
  readonly property string barResetDescription: payload.selectedWindow
    && payload.selectedWindow.resetDescription
    ? String(payload.selectedWindow.resetDescription) : ""

  function capacityColor(percent) {
    var p = Number(percent)
    if (!isFinite(p) || p < 0) return root.dim
    if (p >= 80) return "#38bdf8"
    if (p >= 60) return "#34d399"
    if (p >= 40) return "#facc15"
    if (p >= 20) return "#fb923c"
    return "#fb7185"
  }

  function providerGlyph(provider) {
    if (provider === "codex") return "󰚩"
    if (provider === "claude") return "󰛄"
    if (provider === "antigravity") return "󰊭"
    if (provider === "cursor") return "󰇀"
    return "󰧑"
  }

  function tabName(index) {
    if (index === 1) return "Best"
    if (index === 2) return "Free"
    return "Usage"
  }

  function tabIcon(index) {
    if (index === 1) return "󰔷"
    if (index === 2) return "󰆧"
    return "󰄬"
  }

  function switchTab(delta) {
    activeTab = ((activeTab + delta) % 3 + 3) % 3
    panelFlick.contentY = 0
  }

  function applyPayload(text) {
    var parsed = UsageModel.parsePayload(text)
    if (!parsed) {
      serverOnline = false
      statusMessage = "Dashboard returned invalid data"
      loading = false
      return
    }
    payload = parsed
    serverOnline = true
    loading = false
    lastLoadedMs = Date.now()
    statusMessage = "Updated " + UsageModel.formatUpdated(parsed.refreshedAt)
  }

  function loadUsage() {
    if (fetchProcess.running || refreshProcess.running) return
    loading = true
    fetchProcess.running = true
  }

  function refreshUsage() {
    if (fetchProcess.running || refreshProcess.running) return
    loading = true
    statusMessage = "Refreshing providers…"
    refreshProcess.running = true
  }

  function openDashboard(path) {
    var suffix = path || ""
    openProcess.command = ["xdg-open", root.apiBase + suffix]
    openProcess.running = true
  }

  function barLabel() {
    var glyph = providerGlyph(barProvider)
    if (!serverOnline) return glyph + " —"
    if (barScore < 0) return glyph + " n/a"
    return glyph + " " + barScore + "%"
      + (barResetDescription ? " · " + barResetDescription : "")
  }

  visible: true
  implicitWidth: barButton.implicitWidth + Style.space(6)
  implicitHeight: barButton.implicitHeight

  onOpenedChanged: if (opened) {
    if (!serverOnline || Date.now() - lastLoadedMs > 30000) loadUsage()
    if (panelFlick) panelFlick.contentY = 0
    Qt.callLater(function() { keyCatcher.forceActiveFocus() })
  }

  Component.onCompleted: refreshUsage()

  // Keep the bar current without requiring the panel or refresh button.
  // refreshUsage() rejects overlapping provider syncs.
  Timer {
    id: autoSyncTimer
    interval: 30 * 1000
    running: root.visible
    repeat: true
    onTriggered: root.refreshUsage()
  }

  Process {
    id: fetchProcess
    command: ["curl", "-fsS", "--max-time", "12", root.apiBase + "/api/tray"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyPayload(text)
    }
    onExited: function(exitCode, exitStatus) {
      if (exitCode !== 0) {
        root.serverOnline = false
        root.loading = false
        root.statusMessage = "Start Model Usage on port 3999"
      }
    }
  }

  Process {
    id: refreshProcess
    command: ["curl", "-fsS", "--max-time", "90", root.apiBase + "/api/tray?live=1"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyPayload(text)
    }
    onExited: function(exitCode, exitStatus) {
      if (exitCode !== 0) {
        root.loading = false
        root.statusMessage = "Refresh failed — showing cached values"
      }
    }
  }

  Process { id: openProcess }

  IpcHandler {
    target: root.ipcTarget
    function open(): void { root.open() }
    function close(): void { root.close() }
    function show(): void { root.open() }
    function hide(): void { root.close() }
    function toggle(): void { root.toggle() }
    function refresh(): string { root.refreshUsage(); return "refreshing" }
    function status(): string {
      return JSON.stringify({
        online: root.serverOnline,
        loading: root.loading,
        bestScore: root.bestScore,
        bottleneckScore: root.bottleneckScore,
        barProvider: root.barProvider,
        barWindow: "5-hour",
        barScore: root.barScore,
        refreshedAt: root.payload.refreshedAt || "",
        autoSyncRunning: autoSyncTimer.running,
        autoSyncIntervalMs: autoSyncTimer.interval
      })
    }
  }

  WidgetButton {
    id: barButton
    anchors.fill: parent
    bar: root.bar
    text: root.barLabel()
    fontSize: Style.font.bodySmall
    horizontalMargin: 10
    foreground: root.serverOnline && root.barScore >= 0
      ? root.capacityColor(root.barScore) : root.dim
    active: root.loading
    activeColor: root.accent
    tooltipText: root.serverOnline
      ? "Default agent: " + root.barProviderName + " · 5-hour capacity "
        + (root.barScore >= 0 ? root.barScore + "% remaining" : "unavailable")
        + (root.barResetDescription ? " · resets in " + root.barResetDescription : "")
        + " · click for details"
      : "Model Usage is not reachable on 127.0.0.1:3999"
    onPressed: function(buttonCode) {
      if (buttonCode === Qt.RightButton) root.refreshUsage()
      else if (buttonCode === Qt.MiddleButton) root.openDashboard("")
      else root.toggle()
    }
  }

  KeyboardPanel {
    id: panel
    anchorItem: barButton
    owner: root
    bar: root.bar
    open: root.opened
    centerOnBar: true
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(500))
    contentHeight: panel.fittedContentHeight(contentColumn.implicitHeight, Style.space(700))

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      onMoveRequested: function(dx, dy) {
        if (dx !== 0) root.switchTab(dx)
        else if (dy !== 0)
          panelFlick.contentY = Math.max(0, Math.min(panelFlick.contentY + dy * Style.space(56),
            Math.max(0, panelFlick.contentHeight - panelFlick.height)))
      }
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onTextKey: function(text) {
        if (text === "1") root.activeTab = 0
        else if (text === "2") root.activeTab = 1
        else if (text === "3") root.activeTab = 2
        else if (text === "r" || text === "R") root.refreshUsage()
        else if (text === "o" || text === "O") root.openDashboard("")
      }

      Flickable {
        id: panelFlick
        anchors.fill: parent
        contentWidth: width
        contentHeight: contentColumn.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick
        interactive: contentHeight > height
        QQC.ScrollBar.vertical: QQC.ScrollBar { policy: QQC.ScrollBar.AsNeeded }

        Column {
          id: contentColumn
          width: panelFlick.width
          spacing: Style.space(14)

          Item {
            width: parent.width
            implicitHeight: Math.max(headerIcon.implicitHeight, headerText.implicitHeight, headerActions.implicitHeight)

            Text {
              id: headerIcon
              text: "󰧑"
              color: root.serverOnline ? root.capacityColor(root.bestScore) : root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.display
              anchors.left: parent.left
              anchors.verticalCenter: parent.verticalCenter
            }

            Column {
              id: headerText
              anchors.left: headerIcon.right
              anchors.leftMargin: Style.space(12)
              anchors.right: headerActions.left
              anchors.rightMargin: Style.space(10)
              anchors.verticalCenter: parent.verticalCenter
              spacing: Style.space(1)

              Text {
                width: parent.width
                text: "Model Usage"
                color: root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.title
                font.bold: true
                elide: Text.ElideRight
              }

              Text {
                width: parent.width
                text: root.statusMessage
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                elide: Text.ElideRight
              }
            }

            Row {
              id: headerActions
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              spacing: Style.space(6)

              Button {
                iconText: "󰑐"
                foreground: root.foreground
                bordered: true
                iconSpinning: root.loading
                tooltipText: "Refresh all providers (R)"
                onClicked: root.refreshUsage()
              }

              Button {
                iconText: "󰏌"
                foreground: root.foreground
                bordered: true
                tooltipText: "Open full dashboard (O)"
                onClicked: root.openDashboard("")
              }
            }
          }

          Row {
            id: tabRow
            width: parent.width
            spacing: Style.space(6)

            Repeater {
              model: 3
              Button {
                required property int index
                width: (tabRow.width - tabRow.spacing * 2) / 3
                text: root.tabName(index)
                iconText: root.tabIcon(index)
                foreground: root.foreground
                selected: root.activeTab === index
                bordered: true
                onClicked: {
                  root.activeTab = index
                  panelFlick.contentY = 0
                }
              }
            }
          }

          PanelSeparator { width: parent.width; foreground: root.foreground }

          Column {
            id: usageTab
            visible: root.activeTab === 0
            width: parent.width
            spacing: Style.space(10)

            Text {
              visible: !root.serverOnline
              width: parent.width
              text: "The compact panel connects to the existing local dashboard. Run Model Usage on 127.0.0.1:3999, then refresh."
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
              wrapMode: Text.Wrap
            }

            Repeater {
              model: root.usages

              BorderSurface {
                id: providerCard
                required property var modelData
                property var usage: modelData
                width: usageTab.width
                height: providerContent.implicitHeight + Style.space(24)
                radius: Style.cornerRadius
                color: Style.normalFillFor(root.foreground, root.accent)
                borderSpec: Border.controlSpec("normal", root.foreground, root.accent)

                Column {
                  id: providerContent
                  anchors.left: parent.left
                  anchors.right: parent.right
                  anchors.top: parent.top
                  anchors.margins: Style.space(12)
                  spacing: Style.space(9)

                  Item {
                    width: parent.width
                    implicitHeight: Math.max(providerTitle.implicitHeight, providerStatus.implicitHeight)

                    Row {
                      id: providerTitle
                      anchors.left: parent.left
                      anchors.verticalCenter: parent.verticalCenter
                      spacing: Style.space(8)

                      Text {
                        text: root.providerGlyph(providerCard.usage.id)
                        color: providerCard.usage.available ? root.accent : root.dim
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.icon
                      }

                      Text {
                        text: providerCard.usage.displayName || providerCard.usage.id
                        color: root.foreground
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.body
                        font.bold: true
                      }
                    }

                    Text {
                      id: providerStatus
                      anchors.right: parent.right
                      anchors.verticalCenter: parent.verticalCenter
                      text: providerCard.usage.available ? "CONNECTED" : "UNAVAILABLE"
                      color: providerCard.usage.available ? "#34d399" : "#fb7185"
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.caption
                      font.bold: true
                      font.letterSpacing: 0.8
                    }
                  }

                  Text {
                    visible: providerCard.usage.plan !== undefined && providerCard.usage.plan !== ""
                    width: parent.width
                    text: providerCard.usage.plan || ""
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                  }

                  Text {
                    visible: !providerCard.usage.available && providerCard.usage.error !== undefined
                    width: parent.width
                    text: providerCard.usage.error || "No usage available"
                    color: "#fbbf24"
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.bodySmall
                    wrapMode: Text.Wrap
                  }

                  Repeater {
                    model: providerCard.usage.limits || []

                    Column {
                      id: limitRow
                      required property var modelData
                      property var usageLimit: modelData
                      readonly property int remaining: UsageModel.roundPercent(UsageModel.remainingPercent(usageLimit))
                      width: providerContent.width
                      spacing: Style.space(5)

                      Item {
                        width: parent.width
                        implicitHeight: Math.max(limitName.implicitHeight, limitValue.implicitHeight)

                        Text {
                          id: limitName
                          anchors.left: parent.left
                          anchors.right: limitValue.left
                          anchors.rightMargin: Style.space(8)
                          text: limitRow.usageLimit.name || "Limit"
                          color: root.foreground
                          font.family: root.fontFamily
                          font.pixelSize: Style.font.bodySmall
                          elide: Text.ElideRight
                        }

                        Text {
                          id: limitValue
                          anchors.right: parent.right
                          text: UsageModel.formatLimitValue(limitRow.usageLimit)
                          color: root.capacityColor(limitRow.remaining)
                          font.family: root.fontFamily
                          font.pixelSize: Style.font.bodySmall
                          font.bold: limitRow.remaining >= 0
                        }
                      }

                      Item {
                        visible: limitRow.remaining >= 0
                        width: parent.width
                        height: visible ? Style.space(8) : 0

                        Rectangle {
                          id: capacityTrack
                          anchors.fill: parent
                          radius: height / 2
                          color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12)
                        }

                        // Keep the gradient fixed to the full 0–100% track and
                        // reveal only the remaining portion. This mirrors the
                        // web dashboard: red → orange → yellow → green → blue.
                        Item {
                          id: capacityReveal
                          anchors.left: capacityTrack.left
                          anchors.verticalCenter: capacityTrack.verticalCenter
                          width: capacityTrack.width * Math.max(0, limitRow.remaining) / 100
                          height: capacityTrack.height
                          clip: true

                          Rectangle {
                            width: capacityTrack.width
                            height: capacityTrack.height
                            radius: height / 2
                            gradient: Gradient {
                              orientation: Gradient.Horizontal
                              GradientStop { position: 0.00; color: "#ef4444" }
                              GradientStop { position: 0.18; color: "#ef4444" }
                              GradientStop { position: 0.22; color: "#f97316" }
                              GradientStop { position: 0.38; color: "#f97316" }
                              GradientStop { position: 0.42; color: "#eab308" }
                              GradientStop { position: 0.58; color: "#eab308" }
                              GradientStop { position: 0.62; color: "#10b981" }
                              GradientStop { position: 0.78; color: "#10b981" }
                              GradientStop { position: 0.82; color: "#3b82f6" }
                              GradientStop { position: 1.00; color: "#3b82f6" }
                            }
                          }

                          Behavior on width {
                            NumberAnimation { duration: 320; easing.type: Easing.OutCubic }
                          }
                        }
                      }

                      Text {
                        visible: limitRow.usageLimit.resetDescription !== undefined
                        width: parent.width
                        text: limitRow.usageLimit.resetDescription
                          ? "Reset " + limitRow.usageLimit.resetDescription : ""
                        color: root.faint
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        horizontalAlignment: Text.AlignRight
                        elide: Text.ElideRight
                      }
                    }
                  }

                  Text {
                    width: parent.width
                    text: "Updated " + UsageModel.formatUpdated(providerCard.usage.lastUpdated)
                    color: root.faint
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    horizontalAlignment: Text.AlignRight
                  }
                }
              }
            }
          }

          Column {
            id: rankingTab
            visible: root.activeTab === 1
            width: parent.width
            spacing: Style.space(10)

            Text {
              width: parent.width
              text: "Best capacity right now"
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.title
              font.bold: true
            }

            Text {
              width: parent.width
              text: "Ranked by each provider’s lowest remaining quota."
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.bodySmall
              wrapMode: Text.Wrap
            }

            Repeater {
              model: root.ranking

              BorderSurface {
                id: rankingCard
                required property int index
                required property var modelData
                property var item: modelData
                width: rankingTab.width
                height: Style.space(58)
                radius: Style.cornerRadius
                color: Style.normalFillFor(root.foreground, root.accent)
                borderSpec: Border.controlSpec("normal", root.foreground, root.accent)

                Text {
                  anchors.left: parent.left
                  anchors.leftMargin: Style.space(14)
                  anchors.verticalCenter: parent.verticalCenter
                  text: (index + 1) + "  " + rankingCard.item.displayName
                  color: root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.body
                  font.bold: true
                }

                Column {
                  anchors.right: parent.right
                  anchors.rightMargin: Style.space(14)
                  anchors.verticalCenter: parent.verticalCenter

                  Text {
                    anchors.right: parent.right
                    text: rankingCard.item.available ? Math.round(rankingCard.item.score) + "%" : "n/a"
                    color: rankingCard.item.available ? root.capacityColor(rankingCard.item.score) : root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.title
                    font.bold: true
                  }

                  Text {
                    anchors.right: parent.right
                    text: rankingCard.item.bottleneckLimitName || "Unavailable"
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                  }
                }
              }
            }
          }

          Column {
            id: freeTab
            visible: root.activeTab === 2
            width: parent.width
            spacing: Style.space(10)

            Item {
              width: parent.width
              implicitHeight: Math.max(freeTitle.implicitHeight, freeCount.implicitHeight)

              Text {
                id: freeTitle
                anchors.left: parent.left
                text: "OpenCode Zen free models"
                color: root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.title
                font.bold: true
              }

              Text {
                id: freeCount
                anchors.right: parent.right
                text: root.freeModels.length + " FREE"
                color: "#34d399"
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
                font.bold: true
              }
            }

            Text {
              visible: root.freeModels.length === 0
              width: parent.width
              text: "No free-model snapshot is available yet."
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
            }

            Repeater {
              model: root.freeModels

              BorderSurface {
                id: freeCard
                required property var modelData
                property var freeModel: modelData
                width: freeTab.width
                height: freeContent.implicitHeight + Style.space(20)
                radius: Style.cornerRadius
                color: Style.normalFillFor(root.foreground, root.accent)
                borderSpec: Border.controlSpec("normal", root.foreground, root.accent)

                Column {
                  id: freeContent
                  anchors.left: parent.left
                  anchors.right: parent.right
                  anchors.top: parent.top
                  anchors.margins: Style.space(10)
                  spacing: Style.space(3)

                  Text {
                    width: parent.width
                    text: freeCard.freeModel.displayName || freeCard.freeModel.id
                    color: "#34d399"
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.body
                    font.bold: true
                    elide: Text.ElideRight
                  }

                  Text {
                    width: parent.width
                    text: freeCard.freeModel.id
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideMiddle
                  }
                }
              }
            }
          }

          Row {
            width: parent.width
            spacing: Style.space(6)

            Button {
              width: (parent.width - parent.spacing) / 2
              text: "Full dashboard"
              iconText: "󰏌"
              foreground: root.foreground
              bordered: true
              onClicked: root.openDashboard("")
            }

            Button {
              width: (parent.width - parent.spacing) / 2
              text: "History"
              iconText: "󰋚"
              foreground: root.foreground
              bordered: true
              onClicked: root.openDashboard("/history")
            }
          }
        }
      }
    }
  }
}
