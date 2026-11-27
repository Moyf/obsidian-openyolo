import { SKILL_ID_CHARS } from '../../core/acp/userSkills'

const word = new RegExp(`^[${SKILL_ID_CHARS}]{0,128}$`, 'u')
const referenceStart = '\u2063'
const referenceEnd = '\u2064'
const tags = '[\ufe00-\ufe0f]+'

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

// Invisible delimiters keep the picked identity in the native textarea's edit
// history, so Undo/Redo cannot confuse a typed /id with a picked /id.
// Encode the draft-local index as variation selectors on the end delimiter,
// not on the last visible character. Each tag is bound to one exact ID.
export function skillTag(index: number) {
  return Array.from(index.toString(16), (digit) =>
    String.fromCharCode(0xfe00 + Number.parseInt(digit, 16)),
  ).join('')
}

export function skillToken(id: string, tag: string) {
  return `${referenceStart}/${id}${referenceEnd}${tag}`
}

export function skillReferences(
  text: string,
  picked: ReadonlyMap<string, string>,
) {
  const token = new RegExp(
    `${referenceStart}/([${SKILL_ID_CHARS}]{1,128})${referenceEnd}(${tags})`,
    'gu',
  )
  return [...text.matchAll(token)].flatMap(
    ({ 0: value, 1: id, 2: tag, index }) =>
      picked.get(id) === tag
        ? [{ id, start: index, end: index + value.length }]
        : [],
  )
}

export function visibleDraftText(text: string) {
  const metadata = new RegExp(
    `${referenceStart}|${referenceEnd}(?:${tags})?`,
    'gu',
  )
  return text.replace(metadata, '')
}

export function skillPromptText(text: string, leadingSkill: boolean) {
  // ACP interprets a leading "/" as a command. A picked skill at the head
  // must not impersonate a same-named command, including after history recall.
  return leadingSkill ? `Skill reference: ${text}` : text
}

export function skillPrompt(
  text: string,
  ids: readonly string[],
  leadingSkill = false,
) {
  if (!ids.length) return text
  const exactIds = [...new Set(ids)].map((id) => JSON.stringify(id)).join(', ')
  return `${skillPromptText(text, leadingSkill)}\n\nUse the OpenCode skill tool to load the referenced skill ID(s) exactly as written: ${exactIds}.`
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
