import { ItemView, WorkspaceLeaf } from 'obsidian'
import React from 'react'
import { Root, createRoot } from 'react-dom/client'

import ChatApp from './components/chat/ChatApp'
import {
  LiveEditorSelection,
  type SelectionOrigin,
} from './components/chat/liveEditorSelection'
import { AppProvider } from './contexts/app-context'
import { InputHistoryProvider } from './contexts/input-history-context'
import { LanguageProvider } from './contexts/language-context'
import { ServiceProvider } from './contexts/service-context'
import { SettingsProvider } from './contexts/settings-context'
import YoloPlugin, { CHAT_VIEW_TYPE } from './main'
import { YOLO_ICON_ID } from './yoloIcon'

export class ChatView extends ItemView {
  private root: Root | null = null
  private selection: LiveEditorSelection | null = null
  private stopSelection: (() => void) | null = null

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: YoloPlugin,
  ) {
    super(leaf)
  }

  getViewType() {
    return CHAT_VIEW_TYPE
  }

  getDisplayText() {
    return 'OpenYOLO'
  }

  getIcon() {
    return YOLO_ICON_ID
  }

  routeSelection(origin: SelectionOrigin, explicit: boolean) {
    this.selection?.route(origin, explicit)
  }

  async onOpen(): Promise<void> {
    this.closeComposer()
    const { workspace } = this.app
    const selection = new LiveEditorSelection(workspace, this)
    this.selection = selection
    const refs = [
      workspace.on('active-leaf-change', (leaf) =>
        selection.workspaceChanged(
          leaf?.view instanceof ItemView ? leaf.view : null,
        ),
      ),
      workspace.on('file-open', () => selection.workspaceChanged()),
      workspace.on('layout-change', () => selection.workspaceChanged()),
    ]
    const stopMigration = this.containerEl.onWindowMigrated(() =>
      selection.workspaceChanged(),
    )
    const stopEditor = this.plugin.selectionEvents.add(selection, () =>
      this.closeComposer(),
    )
    this.stopSelection = () => {
      stopEditor()
      for (const ref of refs) workspace.offref(ref)
      stopMigration()
      selection.dispose()
    }
    selection.workspaceChanged()
    const container = this.contentEl
    container.empty()
    container.addClass('yolo-chat-view')
    const root = createRoot(container)
    this.root = root
    root.render(
      <AppProvider app={this.app}>
        <SettingsProvider
          settings={this.plugin.settings}
          setSettings={(next) => this.plugin.saveSettings(next)}
          addSettingsChangeListener={(listener) =>
            this.plugin.addSettingsChangeListener(listener)
          }
        >
          <LanguageProvider>
            <ServiceProvider service={this.plugin.getSessionService()}>
              <InputHistoryProvider value={this.plugin.inputHistory}>
                <ChatApp
                  onOpenSettings={() => this.plugin.openSettings()}
                  selectionSource={selection.store}
                />
              </InputHistoryProvider>
            </ServiceProvider>
          </LanguageProvider>
        </SettingsProvider>
      </AppProvider>,
    )
  }

  async onClose(): Promise<void> {
    this.closeComposer()
  }

  private closeComposer() {
    this.root?.unmount()
    this.root = null
    this.stopSelection?.()
    this.stopSelection = null
    this.selection = null
  }
}
