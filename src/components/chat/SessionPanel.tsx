import type { App } from 'obsidian'
import { Notice } from 'obsidian'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'

import { useApp } from '../../contexts/app-context'
import { useInputHistory } from '../../contexts/input-history-context'
import { useLanguage } from '../../contexts/language-context'
import { useSessionService } from '../../contexts/service-context'
import { useSettings } from '../../contexts/settings-context'
import type { AvailabilityState } from '../../core/acp/service'
import { saveConversationLog } from '../../core/chatLog'
import type { ChatSessionState } from '../../types/chat'

import ChatInput, { InputImage } from './ChatInput'
import type { ComposerAttachment, SubmitResult } from './composer'
import type {
  EditorSelectionSnapshot,
  EditorSelectionSource,
} from './editorSelection'
import { FrameBatcher } from './frameBatcher'
import TodoPanel from './PlanView'
import { buildPromptBlocks } from './promptBlocks'
import { skillPrompt, skillPromptText } from './skillReferences'
import SubagentBrowser from './SubagentBrowser'
import Timeline from './Timeline'

function vaultBasePath(app: App): string {
  const adapter = app.vault.adapter as { getBasePath?: () => string }
  return typeof adapter.getBasePath === 'function' ? adapter.getBasePath() : ''
}

function ErrorBanner({ error }: { error: string }) {
  const { t } = useLanguage()
  if (error === 'opencode-auth-required') {
    return (
      <div className="yolo-acp-error-banner">
        <div className="yolo-acp-error-title">
          {t('chat.authRequired', 'opencode is not authenticated')}
        </div>
        <div className="yolo-acp-error-hint">
          {t(
            'chat.authRequiredHint',
            'Run `opencode auth login` in a terminal, then retry.',
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="yolo-acp-error-banner">
      <div className="yolo-acp-error-title">{error}</div>
    </div>
  )
}

type SessionPanelProps = {
  tabId: string
  availability: AvailabilityState
  viewedChild: string | null
  onViewChild: (sessionId: string | null) => void
  selectionSource: EditorSelectionSource
}

function SessionPanel({
  tabId,
  availability,
  viewedChild,
  onViewChild,
  selectionSource,
}: SessionPanelProps) {
  const service = useSessionService()
  const inputHistory = useInputHistory()
  const app = useApp()
  const { settings } = useSettings()
  const { t } = useLanguage()
  const [state, setState] = useState<ChatSessionState | null>(() =>
    service.getState(tabId),
  )
  const [savingToNote, setSavingToNote] = useState(false)

  useEffect(() => {
    setState(service.getState(tabId))
    const batcher = new FrameBatcher<ChatSessionState>(
      window.requestAnimationFrame.bind(window),
      window.cancelAnimationFrame.bind(window),
      setState,
    )
    const unsubscribe = service.subscribe(tabId, (next) => batcher.push(next))
    return () => {
      unsubscribe()
      batcher.dispose()
    }
  }, [service, tabId])

  const sessionId = state?.sessionId ?? null
  const loadSkills = useMemo(
    () =>
      availability === 'ready'
        ? () => service.listSkills(tabId, sessionId)
        : undefined,
    [availability, service, tabId, sessionId],
  )

  const handleSubmit = useCallback(
    async (
      text: string,
      images: InputImage[],
      attachments: ComposerAttachment[],
      editorSelection?: EditorSelectionSnapshot,
      skillIds?: string[],
      leadingSkill = false,
    ): Promise<SubmitResult> => {
      const blocks = buildPromptBlocks(
        skillPrompt(text, skillIds ?? [], leadingSkill),
        images,
        attachments,
        vaultBasePath(app),
        editorSelection,
      )
      if (!blocks) return 'failed'
      const result = await service.submit(tabId, text, blocks)
      if (result === 'accepted') {
        void inputHistory
          .append(skillPromptText(text, leadingSkill))
          .catch((error) => {
            console.warn('[openyolo] failed to save input history', error)
            new Notice(t('chat.inputHistorySaveFailed'))
          })
      }
      return result
    },
    [service, tabId, app, inputHistory, t],
  )

  const handleCancel = useCallback(() => {
    void service.cancel(tabId)
  }, [service, tabId])

  const handlePermissionRespond = useCallback(
    (toolCallId: string, optionId: string) => {
      service.respondPermission(tabId, toolCallId, optionId)
    },
    [service, tabId],
  )

  const handleModeChange = useCallback(
    (modeId: string) => {
      void service.setMode(tabId, modeId)
    },
    [service, tabId],
  )

  const handleConfigOptionChange = useCallback(
    (configId: string, value: string) => {
      void service.setConfigOption(tabId, configId, value)
    },
    [service, tabId],
  )

  const handleSaveToNote = useCallback(() => {
    if (savingToNote) return
    const current = service.getState(tabId)
    if (!current) {
      new Notice(t('chat.saveToNoteEmpty'))
      return
    }
    setSavingToNote(true)
    void saveConversationLog(app, settings.conversationLogFolder, current)
      .then((path) => {
        new Notice(
          path ? t('chat.saveToNoteSuccess') : t('chat.saveToNoteEmpty'),
        )
      })
      .catch((error) => {
        console.warn('[openyolo] failed to save conversation log', error)
        new Notice(t('chat.saveToNoteFailed'))
      })
      .finally(() => setSavingToNote(false))
  }, [app, savingToNote, service, settings.conversationLogFolder, t, tabId])

  if (!state) return null
  const running = ['preparing', 'running', 'cancelling'].includes(state.status)
  const child = state.subagents.find((child) => child.sessionId === viewedChild)

  return (
    <div className="yolo-acp-session is-active">
      {child ? (
        <SubagentBrowser
          key={child.sessionId}
          tabId={tabId}
          info={child}
          onBack={() =>
            onViewChild(
              child.parentSessionId === state.sessionId
                ? null
                : child.parentSessionId,
            )
          }
          onOpen={onViewChild}
        />
      ) : null}
      <div className="yolo-acp-session-content" hidden={child !== undefined}>
        <Timeline
          state={state}
          onPermissionRespond={handlePermissionRespond}
          onOpenSubagent={onViewChild}
        />
        <div className="yolo-chat-footer">
          {state.plan.length > 0 ? <TodoPanel entries={state.plan} /> : null}
          {state.error ? <ErrorBanner error={state.error} /> : null}
          <ChatInput
            running={running}
            disabled={state.status === 'loading'}
            commands={state.commands}
            loadSkills={loadSkills}
            mode={state.mode}
            configOptions={state.configOptions}
            onModeChange={handleModeChange}
            onConfigOptionChange={handleConfigOptionChange}
            onSubmit={handleSubmit}
            onCancel={handleCancel}
            savingToNote={savingToNote}
            onSaveToNote={handleSaveToNote}
            selectionSource={child ? undefined : selectionSource}
          />
        </div>
      </div>
    </div>
  )
}

export default memo(SessionPanel)
