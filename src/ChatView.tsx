import { ItemView, MarkdownView, WorkspaceLeaf } from 'obsidian'
import React from 'react'
import { Root, createRoot } from 'react-dom/client'

import ChatApp from './components/chat/ChatApp'
import {
  EditorSelectionInbox,
  captureEditorSelection,
} from './components/chat/editorSelection'
import { AppProvider } from './contexts/app-context'
import { InputHistoryProvider } from './contexts/input-history-context'
import { LanguageProvider } from './contexts/language-context'
import { ServiceProvider } from './contexts/service-context'
import { SettingsProvider } from './contexts/settings-context'
import YoloPlugin, { CHAT_VIEW_TYPE } from './main'
import { YOLO_ICON_ID } from './yoloIcon'

export class ChatView extends ItemView {
  readonly selectionInbox = new EditorSelectionInbox()
  private root: Root | null = null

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

  onload() {
    const doc = this.containerEl.ownerDocument
    const isComposer = (target: EventTarget | null) => {
      const textarea = this.contentEl.querySelector('.yolo-acp-textarea')
      return textarea && target === textarea
    }
    const captureFrom = (from: EventTarget | null) => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView)
      const NodeType = doc.defaultView?.Node
      if (
        view?.getMode() !== 'source' ||
        !NodeType ||
        !(from instanceof NodeType)
      )
        return
      // Only the editor being left can supply a selection. A blurred editor
      // (including the last active note behind the sidebar) keeps its range.
      const editorContent = view.contentEl.querySelector('.cm-content')
      if (!editorContent?.contains(from)) return
      const snapshot = captureEditorSelection(view.editor, view.file)
      if (snapshot) this.selectionInbox.offer({ snapshot, source: 'composer' })
    }
    // Pointerdown precedes Obsidian activating the sidebar and blurring CM.
    this.registerDomEvent(
      doc,
      'pointerdown',
      (event) => {
        if (event.button === 0 && isComposer(event.target))
          captureFrom(doc.activeElement)
      },
      { capture: true },
    )
    // Direct keyboard/programmatic focus transfers have no pointer event.
    this.registerDomEvent(
      doc,
      'focusout',
      (event) => {
        if (isComposer(event.relatedTarget)) captureFrom(event.target)
      },
      { capture: true },
    )
  }

  async onOpen(): Promise<void> {
    if (this.root) {
      this.root.unmount()
      this.root = null
    }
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
                  selectionInbox={this.selectionInbox}
                />
              </InputHistoryProvider>
            </ServiceProvider>
          </LanguageProvider>
        </SettingsProvider>
      </AppProvider>,
    )
  }

  async onClose(): Promise<void> {
    this.selectionInbox.discardPending()
    this.root?.unmount()
    this.root = null
  }
}
