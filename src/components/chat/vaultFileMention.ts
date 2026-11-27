export type VaultFileMention = {
  start: number
  end: number
  query: string
}

const TEXT_FILE_EXT =
  /\.(md|markdown|txt|text|json|jsonc|csv|tsv|log|ya?ml|xml|toml|ini)$/i

export function isTextAttachmentName(name: string): boolean {
  return TEXT_FILE_EXT.test(name)
}

export function isImeKey(event: {
  isComposing: boolean
  key: string
  keyCode: number
}): boolean {
  // Some IMEs report the candidate-confirming key as 229, even after isComposing clears.
  return event.isComposing || event.key === 'Process' || event.keyCode === 229
}

export function findVaultFileMention(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): VaultFileMention | null {
  if (selectionStart !== selectionEnd) return null
  let start = selectionStart
  while (start > 0 && !/\s/.test(value[start - 1])) start--
  const token = value.slice(start, selectionStart)
  if (!token.startsWith('@') || token.includes('@', 1)) return null
  return { start, end: selectionStart, query: token.slice(1) }
}

export function removeVaultFileMention(
  value: string,
  mention: VaultFileMention,
): string {
  return value.slice(0, mention.start) + value.slice(mention.end)
}
