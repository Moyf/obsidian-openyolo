import {
  MarkdownView,
  Notice,
  Platform,
  Plugin,
  WorkspaceLeaf,
  addIcon,
} from 'obsidian'

import { ChatView } from './ChatView'
import {
  EditorSelectionEvents,
  type SelectionOrigin,
  selectionOrigin,
} from './components/chat/liveEditorSelection'
import { addMarkdownCopyButtons } from './components/chat/markdownCopy'
import { syncAgentsMd } from './core/acp/agentsMd'
import type { AcpSessionService } from './core/acp/service'
import { InputHistory } from './core/inputHistory'
import { getUiLanguage, loadLocale, t } from './i18n'
import { sameConnectionSettings } from './settings/connectionSettings'
import {
  DEFAULT_SETTINGS,
  YoloSettings,
  normalizeSettings,
} from './settings/schema/setting.types'
import { SerialWriter } from './settings/serialWriter'
import { YoloSettingTab } from './settings/SettingTab'
import { YOLO_ICON_ID, YOLO_ICON_SVG } from './yoloIcon'

export const CHAT_VIEW_TYPE = 'yolo-lite-chat-view'

const CONNECTION_RESTART_DEBOUNCE_MS = 750

type PluginData = YoloSettings & { inputHistory: readonly string[] }

export default class YoloPlugin extends Plugin {
  settings: YoloSettings = DEFAULT_SETTINGS
  readonly selectionEvents = new EditorSelectionEvents()
  readonly inputHistory = new InputHistory(() => this.savePluginData())
  private sessionService: AcpSessionService | null = null
  private settingsListeners = new Set<(settings: YoloSettings) => void>()
  private statusBarItem: HTMLElement | null = null
  private agentsMdSyncTimer: number | null = null
  private connectionRestartTimer: number | null = null
  private settingTab: YoloSettingTab | null = null
  private unsubscribeActivityChange: (() => void) | null = null
  private activationPromise: Promise<ChatView | null> | null = null
  private unloading = false
  private readonly settingsWriter = new SerialWriter<PluginData>((data) =>
    this.saveData(data),
  )

  async onload() {
    this.unloading = false
    await Promise.all([loadLocale('en'), loadLocale('zh')])
    await this.loadSettings()

    if (!Platform.isDesktopApp) {
      new Notice(
        t('setup.desktopRequired', 'OpenYOLO requires Obsidian desktop.'),
      )
      return
    }

    this.registerMarkdownPostProcessor(addMarkdownCopyButtons, -100)

    const { AcpSessionService } = await import('./core/acp/service')
    this.sessionService = new AcpSessionService(
      this.app,
      () => this.settings,
      this.manifest.version,
      (configId, value) => {
        const next = {
          ...this.settings,
          savedConfigSelections: {
            ...this.settings.savedConfigSelections,
            [configId]: value,
          },
        }
        void this.saveSettings(next)
      },
    )
    // Startup must not inspect AGENTS.md when management is off. A settings
    // change can still intentionally request cleanup through the sync path.
    if (this.settings.manageAgentsMd) void this.syncAgentsMdNow()

    addIcon(YOLO_ICON_ID, YOLO_ICON_SVG)
    this.registerEditorExtension(this.selectionEvents.extension())
    this.registerView(
      CHAT_VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new ChatView(leaf, this),
    )

    const ribbon = this.addRibbonIcon(YOLO_ICON_ID, 'OpenYOLO', () => {
      this.openChat()
    })
    // Keep editor focus until the ribbon click can read the live selection.
    this.registerDomEvent(ribbon, 'mousedown', (event) => {
      if (
        event.button === 0 &&
        this.app.workspace.activeEditor?.editor?.hasFocus()
      ) {
        event.preventDefault()
      }
    })

    this.addCommand({
      id: 'open-chat',
      name: t('commands.openChat'),
      callback: () => this.openChat(),
    })
    this.addCommand({
      id: 'attach-editor-selection',
      name: t('commands.attachEditorSelection'),
      editorCheckCallback: (checking, editor, info) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView)
        if (view?.getMode() !== 'source' || view.editor !== editor) {
          return false
        }
        if (info.file?.extension !== 'md' || !editor.somethingSelected())
          return false
        const origin = selectionOrigin(view)
        if (!origin || origin.file !== info.file) return false
        if (!checking) this.openWithSelection(origin, true)
        return true
      },
    })
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor, info) => {
        const origin = selectionOrigin(
          this.app.workspace.getActiveViewOfType(MarkdownView),
        )
        if (
          origin?.editor !== editor ||
          origin.file !== info.file ||
          !editor.somethingSelected()
        )
          return
        menu.addItem((item) =>
          item
            .setTitle(t('commands.attachEditorSelectionMenu'))
            .setIcon(YOLO_ICON_ID)
            .onClick(() => this.openWithSelection(origin, true)),
        )
      }),
    )

    this.settingTab = new YoloSettingTab(this.app, this)
    this.addSettingTab(this.settingTab)

    this.statusBarItem = this.addStatusBarItem()
    this.unsubscribeActivityChange = this.sessionService.onActivityChange(() =>
      this.updateStatusBar(),
    )
    this.updateStatusBar()
  }

  onunload() {
    this.unloading = true
    this.selectionEvents.dispose()
    this.cancelConnectionRestart()
    this.settingTab?.dispose()
    this.unsubscribeActivityChange?.()

    if (this.agentsMdSyncTimer !== null) {
      window.clearTimeout(this.agentsMdSyncTimer)
      this.agentsMdSyncTimer = null
    }

    const service = this.sessionService
    void service?.dispose()

    this.settingTab = null
    this.unsubscribeActivityChange = null
    this.sessionService = null
    this.statusBarItem = null
    this.activationPromise = null
  }

  private updateStatusBar() {
    if (!this.statusBarItem || !this.sessionService) return
    const running = this.sessionService.getRunningCount()
    this.statusBarItem.setText(
      running > 0 ? t('statusBar.running', 'YOLO: running') : '',
    )
  }

  getSessionService(): AcpSessionService {
    if (!this.sessionService) {
      throw new Error('Session service is unavailable on this platform')
    }
    return this.sessionService
  }

  async activateView() {
    if (this.activationPromise) return this.activationPromise
    const activation = this.activateViewInternal()
    this.activationPromise = activation
    try {
      return await activation
    } finally {
      if (this.activationPromise === activation) this.activationPromise = null
    }
  }

  private openChat() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView)
    this.openWithSelection(selectionOrigin(view))
  }

  private openWithSelection(origin: SelectionOrigin | null, explicit = false) {
    const doc = origin?.view.containerEl.ownerDocument
    const existing = this.app.workspace
      .getLeavesOfType(CHAT_VIEW_TYPE)
      .find((leaf) => !doc || leaf.view.containerEl.ownerDocument === doc)
    if (existing?.view instanceof ChatView) {
      if (origin) existing.view.routeSelection(origin, explicit)
      void this.app.workspace.revealLeaf(existing)
      return
    }
    void this.activateView().then((view) => {
      if (origin && !this.unloading) {
        view?.routeSelection(origin, explicit)
      }
    })
  }

  private async activateViewInternal() {
    const { workspace } = this.app
    const open = async () => {
      if (this.unloading || !this.sessionService) return null
      let leaf = workspace.getLeavesOfType(CHAT_VIEW_TYPE)[0]
      if (!leaf) {
        leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true)
        await leaf.setViewState({ type: CHAT_VIEW_TYPE, active: true })
      }
      void workspace.revealLeaf(leaf)
      return leaf.view instanceof ChatView ? leaf.view : null
    }
    if (!workspace.layoutReady) {
      await new Promise<void>((resolve) => workspace.onLayoutReady(resolve))
    }
    return open()
  }

  openSettings() {
    const setting = (
      this.app as unknown as {
        setting?: { open?: () => void; openTabById?: (id: string) => void }
      }
    ).setting
    setting?.open?.()
    setting?.openTabById?.(this.manifest.id)
  }

  async loadSettings() {
    const data: unknown = await this.loadData()
    this.settings = normalizeSettings(data, getUiLanguage())
    this.inputHistory.restore(
      typeof data === 'object' && data !== null && 'inputHistory' in data
        ? data.inputHistory
        : undefined,
    )
  }

  private savePluginData(): Promise<void> {
    return this.settingsWriter.write({
      ...this.settings,
      inputHistory: this.inputHistory.getEntries(),
    })
  }

  async saveSettings(next: YoloSettings) {
    const previous = this.settings
    const connectionChanged = !sameConnectionSettings(previous, next)
    if (connectionChanged) this.cancelConnectionRestart()
    this.settings = next
    for (const listener of this.settingsListeners) {
      listener(next)
    }
    if (
      previous.manageAgentsMd !== next.manageAgentsMd ||
      previous.systemPrompt !== next.systemPrompt
    ) {
      this.scheduleAgentsMdSync()
    }
    await this.savePluginData()
    if (
      connectionChanged &&
      !this.unloading &&
      sameConnectionSettings(this.settings, next)
    ) {
      this.scheduleConnectionRestart(next)
    }
  }

  private scheduleConnectionRestart(settings: YoloSettings) {
    this.cancelConnectionRestart()
    this.connectionRestartTimer = window.setTimeout(() => {
      this.connectionRestartTimer = null
      if (this.unloading || !sameConnectionSettings(this.settings, settings)) {
        return
      }
      void this.restartBackend()
    }, CONNECTION_RESTART_DEBOUNCE_MS)
  }

  private cancelConnectionRestart() {
    if (this.connectionRestartTimer === null) return
    window.clearTimeout(this.connectionRestartTimer)
    this.connectionRestartTimer = null
  }

  private async restartBackend() {
    try {
      await this.sessionService?.restart()
    } catch (error) {
      console.warn('[openyolo] failed to restart ACP backend', error)
      new Notice(
        t(
          'settings.backendRestartFailed',
          'Saved the connection settings, but restarting opencode failed.',
        ),
      )
    }
  }

  private scheduleAgentsMdSync() {
    if (this.agentsMdSyncTimer !== null) {
      window.clearTimeout(this.agentsMdSyncTimer)
    }
    this.agentsMdSyncTimer = window.setTimeout(() => {
      this.agentsMdSyncTimer = null
      void this.syncAgentsMdNow()
    }, 1000)
  }

  private async syncAgentsMdNow() {
    if (!Platform.isDesktopApp) return
    try {
      await syncAgentsMd(
        this.app,
        this.settings.systemPrompt,
        this.settings.manageAgentsMd,
      )
    } catch (error) {
      console.warn('[openyolo] failed to sync AGENTS.md', error)
    }
  }

  addSettingsChangeListener(
    listener: (settings: YoloSettings) => void,
  ): () => void {
    this.settingsListeners.add(listener)
    return () => {
      this.settingsListeners.delete(listener)
    }
  }
}
