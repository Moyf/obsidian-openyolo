import type { AvailableCommand } from '@agentclientprotocol/sdk/unstable'
import { useLayoutEffect, useRef } from 'react'

import { useLanguage } from '../../contexts/language-context'
import type { SlashSkill } from '../../core/acp/userSkills'

export type SlashCandidate =
  | { kind: 'command'; item: AvailableCommand }
  | { kind: 'skill'; item: SlashSkill }

export function SlashPicker({
  id,
  items,
  active,
  onPick,
}: {
  id: string
  items: SlashCandidate[]
  active: number
  onPick: (candidate: SlashCandidate) => void
}) {
  const { t } = useLanguage()
  const activeEl = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    activeEl.current?.scrollIntoView?.({ block: 'nearest' })
  }, [active, items])

  return (
    <div className="yolo-popover-surface yolo-popover-surface--default yolo-acp-command-popup">
      <div
        id={id}
        className="yolo-model-select-list"
        role="listbox"
        aria-label={t('chat.slashSuggestions')}
      >
        {(['command', 'skill'] as const).map((kind) => {
          const label =
            kind === 'command' ? t('chat.slashCommands') : t('chat.slashSkills')
          const rows = items.map((candidate, index) => {
            if (candidate.kind !== kind) return null
            const label =
              candidate.kind === 'command'
                ? candidate.item.name
                : candidate.item.id
            const displayName =
              candidate.kind === 'skill' && candidate.item.name !== label
                ? candidate.item.name
                : null
            return (
              <button
                id={`${id}-${index}`}
                key={label}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={active === index}
                ref={active === index ? activeEl : undefined}
                className={`yolo-popover-item yolo-acp-command-item${active === index ? ' is-active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onPick(candidate)}
              >
                <span className="yolo-acp-command-item__content">
                  <span className="yolo-acp-command-item__label">
                    /{label}
                    {displayName ? ` · ${displayName}` : ''}
                    {candidate.kind === 'skill' &&
                    candidate.item.scope === 'vault'
                      ? ` · ${t('chat.slashVaultScope')}`
                      : ''}
                  </span>
                  {candidate.item.description && (
                    <span className="yolo-acp-command-desc">
                      {candidate.item.description}
                    </span>
                  )}
                </span>
              </button>
            )
          })
          return rows.some(Boolean) ? (
            <div key={kind} role="group" aria-label={label}>
              <div className="yolo-acp-slash-heading" aria-hidden="true">
                {label}
              </div>
              {rows}
            </div>
          ) : null
        })}
      </div>
    </div>
  )
}
