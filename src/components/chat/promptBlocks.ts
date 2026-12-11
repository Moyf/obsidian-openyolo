import { join } from 'path'
import { pathToFileURL } from 'url'

import type { ContentBlock } from '@agentclientprotocol/sdk/unstable'

import { type ComposerAttachment, hasSlashCommandPrefix } from './composer'
import {
  type EditorSelectionSnapshot,
  selectionPrompt,
} from './editorSelection'
import type { InputImage } from './inputFiles'

function quoteVaultPath(path: string): string {
  // Keep filenames on one line and escape syntax for mentions, inline shell,
  // links and markup without losing the original path when decoded as JSON.
  return JSON.stringify(path).replace(
    /[@!`<>&:[\]\u0085\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}

export function buildPromptBlocks(
  text: string,
  images: readonly InputImage[],
  attachments: readonly ComposerAttachment[],
  basePath: string,
  selection?: EditorSelectionSnapshot,
): ContentBlock[] | null {
  const vaultPaths = new Set(
    attachments.flatMap((attachment) =>
      attachment.kind === 'vault-path' ? [attachment.path] : [],
    ),
  )
  // OpenCode joins all text blocks before slash detection and interpolates
  // trailing text into command templates. Never send the metadata as arguments.
  if (vaultPaths.size > 0 && hasSlashCommandPrefix(text)) return null

  const blocks: ContentBlock[] = []
  if (text) {
    blocks.push({ type: 'text', text })
  }
  if (selection) blocks.push({ type: 'text', text: selectionPrompt(selection) })
  for (const image of images) {
    blocks.push({
      type: 'image',
      data: image.data,
      mimeType: image.mimeType,
    })
  }
  for (const attachment of attachments) {
    if (attachment.kind === 'vault-path') continue
    const absolutePath = attachment.absolute
      ? attachment.path
      : basePath
        ? join(basePath, attachment.path)
        : attachment.path
    blocks.push({
      type: 'resource_link',
      uri: pathToFileURL(absolutePath).href,
      name: attachment.name,
      // OpenCode only inlines the contents of text/plain attachments.
      mimeType: 'text/plain',
    })
  }
  if (vaultPaths.size > 0) {
    const paths = Array.from(vaultPaths, quoteVaultPath).join(', ')
    blocks.push({
      type: 'text',
      text: `\n\nVault-relative file paths (path only, contents not attached): [${paths}]`,
    })
  }
  return blocks
}
