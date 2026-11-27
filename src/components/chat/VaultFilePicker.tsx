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
  const pathOnlyLabel = t('chat.vaultFilePathOnly', 'Path only')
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
          const pathOnly = !isTextAttachmentName(file.name)
          return (
            <button
              key={file.path}
              id={`${id}-${index}`}
              ref={activeIndex === index ? activeRef : undefined}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={activeIndex === index}
              aria-label={
                pathOnly ? `${file.path} (${pathOnlyLabel})` : undefined
              }
              title={file.path}
              className={`yolo-popover-item yolo-acp-command-item${
                activeIndex === index ? ' is-active' : ''
              }`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(file)}
            >
              <span className="yolo-acp-command-item__content">
                <span className="yolo-acp-command-item__label">
                  {file.name}
                </span>
                <span className="yolo-acp-command-desc">
                  {file.parent?.path ?? '/'}
                </span>
              </span>
              {pathOnly ? (
                <span className="yolo-acp-path-only-label">
                  {pathOnlyLabel}
                </span>
              ) : null}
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
