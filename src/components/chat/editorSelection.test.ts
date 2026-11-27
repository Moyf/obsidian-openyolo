import type { Editor, TFile } from 'obsidian'

import {
  EditorSelectionInbox,
  captureEditorSelection,
  selectionLineRange,
  selectionPreview,
  selectionPrompt,
} from './editorSelection'

describe('editor selection capture', () => {
  it('previews a short grapheme-safe prefix without changing the source text', () => {
    const prefix = `${'x'.repeat(31)}👩🏽‍💻`
    const text = `${prefix}e\u0301 after`
    expect(selectionPreview(text)).toBe(`${prefix}…`)
    expect(selectionPreview('  abc\n  简体  ')).toBe('abc 简体')
    expect(selectionPreview(`e${'\u0301'.repeat(300)} after`)).toBe('…')
    expect(selectionPreview('  \t\n  ')).toBe('…')
  })

  it('reads the exact editor buffer and an inclusive 1-based line range', () => {
    const file = { extension: 'md', path: 'Drafts/Test.md' } as TFile
    const getSelection = jest.fn(() => '  unsaved context\n')
    const listSelections = jest.fn(() => [{}])
    const editor = {
      getSelection,
      listSelections,
      getCursor: (side: string) =>
        side === 'from' ? { line: 2, ch: 1 } : { line: 3, ch: 0 },
    } as unknown as Editor
    const snapshot = captureEditorSelection(editor, file)!
    expect(snapshot).toEqual({
      path: file.path,
      text: '  unsaved context\n',
      lines: [3, 3],
    })
    expect(getSelection).toHaveBeenCalledTimes(1)
    file.path = 'Renamed.md'
    getSelection.mockReturnValue('edited')
    expect(selectionPrompt(snapshot)).toBe(
      'Selected text from "Drafts/Test.md", line 3:\n  unsaved context\n',
    )
    listSelections.mockReturnValue([{}, {}])
    expect(captureEditorSelection(editor, file)?.lines).toBeUndefined()
    getSelection.mockReturnValue('')
    expect(captureEditorSelection(editor, file)).toBeNull()
  })

  it('preserves the full text even when there is no reliable line range', () => {
    const text = ` ${'partial line '.repeat(10_000)}  \n`
    expect(selectionLineRange(undefined)).toBe('')
    expect(selectionPrompt({ path: 'Drafts/Large.md', text })).toBe(
      `Selected text from "Drafts/Large.md":\n${text}`,
    )
  })

  it('delivers at most one initial request and does not forward it to another draft', () => {
    const inbox = new EditorSelectionInbox()
    const request = {
      snapshot: { path: 'One.md', text: 'one' },
      source: 'open' as const,
    }
    inbox.offer(request)
    inbox.offer({
      snapshot: { path: 'Two.md', text: 'two' },
      source: 'explicit',
    })
    const receiver = jest.fn()
    inbox.connect(receiver)()
    expect(receiver).toHaveBeenCalledTimes(1)
    expect(receiver).toHaveBeenCalledWith(request)
    inbox.offer(request)
    inbox.connect(receiver)()
    expect(receiver).toHaveBeenCalledTimes(1)
  })

  it('does not deliver a request discarded before the composer connects', () => {
    const inbox = new EditorSelectionInbox()
    inbox.offer({ snapshot: { path: 'One.md', text: 'one' }, source: 'open' })
    inbox.discardPending()
    const receiver = jest.fn()
    inbox.connect(receiver)()
    expect(receiver).not.toHaveBeenCalled()
  })
})
