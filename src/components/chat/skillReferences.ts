import { SKILL_ID_CHARS } from '../../core/acp/userSkills'

const word = new RegExp(`^[${SKILL_ID_CHARS}]{0,128}$`, 'u')

export function slashAtCaret(
  text: string,
  caret: number,
  selectionEnd: number,
) {
  if (caret !== selectionEnd) return null
  const start = text.lastIndexOf('/', caret - 1)
  if (
    caret <= start ||
    start < 0 ||
    (start > 0 && !/\s/u.test(text[start - 1]))
  ) {
    return null
  }
  const end =
    caret +
    (text.slice(caret).search(/\s/u) === -1
      ? text.length - caret
      : text.slice(caret).search(/\s/u))
  const query = text.slice(start + 1, caret)
  // Validate the entire word: a caret before the second slash in /dir/file
  // must not offer completion either.
  if (!word.test(text.slice(start + 1, end))) return null
  return { start, end, query: query.toLowerCase() }
}

export function skillToken(id: string) {
  return `[skill:${id}]`
}

export function skillReferences(text: string, picked: ReadonlySet<string>) {
  const token = new RegExp(`\\[skill:([${SKILL_ID_CHARS}]{1,128})\\]`, 'gu')
  return [...text.matchAll(token)].flatMap(({ 0: value, 1: id, index }) =>
    picked.has(id) ? [{ id, start: index, end: index + value.length }] : [],
  )
}

export function skillPrompt(text: string, ids: readonly string[]) {
  if (!ids.length) return text
  const exactIds = [...new Set(ids)].map((id) => JSON.stringify(id)).join(', ')
  // Keep actual leading ACP commands intact. A picked skill starts with "[",
  // never "/", so it cannot impersonate a command even at offset zero.
  return `${text}\n\nUse the OpenCode skill tool to load the referenced skill ID(s) exactly as written: ${exactIds}.`
}

export function replaceDraftRange(
  textarea: HTMLTextAreaElement,
  start: number,
  end: number,
  replacement: string,
) {
  textarea.focus()
  const before = textarea.value
  const after = before.slice(0, start) + replacement + before.slice(end)
  textarea.setSelectionRange(start, end)
  // Chromium performs these as native edits, including Undo/Redo. setRangeText
  // is the text-only fallback when the host does not support the editing command.
  const editor: {
    execCommand?: (command: string, showUI: boolean, text: string) => boolean
  } = textarea.ownerDocument
  editor.execCommand?.(
    replacement ? 'insertText' : 'delete',
    false,
    replacement,
  )
  if (textarea.value !== after) {
    textarea.setRangeText(replacement, start, end, 'end')
  }
  return textarea.value
}
