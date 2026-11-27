/// <reference lib="es2022.intl" />

import type { Editor, TFile } from 'obsidian'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function selectionPreview(text: string, maxGraphemes = 32): string {
  // Iterate only the start of the excerpt and cap code units too: one
  // grapheme can include a very long run of combining marks.
  let preview = ''
  let count = 0
  let space = false
  for (const { segment, index } of segmenter.segment(text)) {
    if (index + segment.length > 256) return `${preview}…`
    if (/^\s+$/u.test(segment)) {
      space = count > 0
      continue
    }
    count += space ? 2 : 1
    if (count > maxGraphemes) return `${preview}…`
    preview += space ? ` ${segment}` : segment
    space = false
  }
  return preview || '…'
}

export type EditorSelectionSnapshot = Readonly<{
  path: string
  text: string
  lines?: readonly [first: number, last: number]
}>

export function captureEditorSelection(
  editor: Editor | undefined,
  file: TFile | null,
): EditorSelectionSnapshot | null {
  if (!editor || file?.extension !== 'md') return null
  const text = editor.getSelection()
  if (!text) return null
  const path = file.path
  // Obsidian's getSelection() reads the main range. Do not label multiple ranges.
  if (editor.listSelections().length !== 1) return { path, text }
  const from = editor.getCursor('from')
  const to = editor.getCursor('to')
  return {
    path,
    text,
    lines: [from.line + 1, to.line + (to.ch === 0 ? 0 : 1)],
  }
}

type Request = {
  snapshot: EditorSelectionSnapshot
  source: 'open' | 'composer' | 'explicit'
}

/** One-shot delivery to this view, including its first React mount. */
export class EditorSelectionInbox {
  private pending: Request | null = null
  private receiver: ((request: Request) => void) | null = null
  private mounted = false

  offer(request: Request) {
    if (this.receiver) this.receiver(request)
    else if (!this.mounted) this.pending ??= request
  }

  discardPending() {
    this.pending = null
  }

  connect(receiver: (request: Request) => void) {
    this.mounted = true
    this.receiver = receiver
    const request = this.pending
    this.discardPending()
    if (request) receiver(request)
    return () => {
      if (this.receiver === receiver) this.receiver = null
    }
  }
}

export function selectionLineRange(
  lines: EditorSelectionSnapshot['lines'],
  separator = '–',
): string {
  if (!lines) return ''
  const [first, last] = lines
  return first === last ? String(first) : `${first}${separator}${last}`
}

export function selectionPrompt(snapshot: EditorSelectionSnapshot): string {
  const lines = selectionLineRange(snapshot.lines)
  const label = snapshot.lines?.[0] === snapshot.lines?.[1] ? 'line' : 'lines'
  const location = lines ? `, ${label} ${lines}` : ''
  return `Selected text from ${JSON.stringify(snapshot.path)}${location}:\n${snapshot.text}`
}
