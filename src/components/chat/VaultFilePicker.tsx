import type { TFile } from 'obsidian'
import { useEffect, useRef } from 'react'

import { useLanguage } from '../../contexts/language-context'

import { isTextAttachmentName } from './vaultFileMention'

export function VaultFilePicker({
  id,
  files,
  activeIndex,
  onPick,
}: {
  id: string
  files: readonly TFile[]
  activeIndex: number
  onPick: (file: TFile) => void
}) {
  const { t } = useLanguage()
  const activeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [files, activeIndex])

  return (
    <div className="yolo-popover-surface yolo-popover-surface--default yolo-acp-command-popup">
      <div
        id={id}
        className="yolo-model-select-list"
        role="listbox"
        aria-label={t('chat.vaultFiles', 'Vault files')}
      >
        {files.map((file, index) => {
          const supported = isTextAttachmentName(file.name)
          return (
            <button
              key={file.path}
              id={`${id}-${index}`}
              ref={activeIndex === index ? activeRef : undefined}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={activeIndex === index}
              aria-disabled={!supported}
              title={file.path}
              className={`yolo-popover-item yolo-acp-command-item${
                activeIndex === index ? ' is-active' : ''
              }`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (supported) onPick(file)
              }}
            >
              <span className="yolo-acp-command-item__content">
                <span className="yolo-acp-command-item__label">
                  {file.name}
                </span>
                <span className="yolo-acp-command-desc">
                  {file.parent?.path ?? '/'}
                </span>
                {!supported ? (
                  <span className="yolo-acp-command-desc">
                    {t(
                      'chat.vaultFileUnsupported',
                      'Only text files can be attached here.',
                    )}
                  </span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
      {files.length === 0 ? (
        <div className="yolo-acp-note-results-limited" role="status">
          {t('chat.noVaultFiles', 'No matching vault files.')}
        </div>
      ) : null}
    </div>
  )
}
