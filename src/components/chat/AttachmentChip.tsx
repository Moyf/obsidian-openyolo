import { X } from 'lucide-react'
import { setTooltip } from 'obsidian'
import { type ReactNode, useCallback, useId } from 'react'

type AttachmentChipProps = {
  className?: string
  label: string
  tooltip: string
  included: boolean
  disabled: boolean
  onToggle: () => void
  removal?: { label: string; onClick: () => void }
  children: ReactNode
}

export function AttachmentChip({
  className = '',
  label,
  tooltip,
  included,
  disabled,
  onToggle,
  removal,
  children,
}: AttachmentChipProps) {
  const labelId = useId()
  const tooltipRef = useCallback(
    (button: HTMLButtonElement | null) => {
      if (button)
        setTooltip(button, tooltip, {
          placement: 'top',
          classes: ['yolo-acp-chip-tooltip'],
          delay: 350,
        })
    },
    [tooltip],
  )

  return (
    <span
      className={`yolo-acp-note-chip ${className}`}
      data-included={included}
    >
      {removal ? (
        <button
          type="button"
          className="yolo-acp-note-chip__remove"
          disabled={disabled}
          aria-label={removal.label}
          onClick={removal.onClick}
        >
          <X size={12} aria-hidden="true" />
        </button>
      ) : null}
      <button
        ref={tooltipRef}
        type="button"
        className="yolo-acp-note-chip__toggle"
        disabled={disabled}
        aria-pressed={included}
        // Obsidian's tooltip reads/writes aria-label. Keep the accessible
        // toggle name stable via aria-labelledby, regardless of tooltip text.
        aria-labelledby={labelId}
        aria-description={tooltip !== label ? tooltip : undefined}
        onClick={onToggle}
      >
        {children}
      </button>
      <span id={labelId} hidden>
        {label}
      </span>
    </span>
  )
}
