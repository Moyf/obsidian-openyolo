import {
  findVaultFileMention,
  isImeKey,
  isTextAttachmentName,
  removeVaultFileMention,
} from './vaultFileMention'

describe('vault file mention tokens', () => {
  it('opens on a bare @ and matches a path or Unicode filename fragment', () => {
    expect(findVaultFileMention('@', 1, 1)).toEqual({
      start: 0,
      end: 1,
      query: '',
    })
    const text = 'Read @folder/笔记'
    expect(findVaultFileMention(text, text.length, text.length)?.query).toBe(
      'folder/笔记',
    )
  })

  it.each(['a@b', '@@file', '@file ', '@file\n', '/init'])(
    'does not treat %j as an active token',
    (text) => {
      expect(findVaultFileMention(text, text.length, text.length)).toBeNull()
    },
  )

  it('rejects selections and removes only the token up to the caret', () => {
    const text = 'Read @file, then summarize'
    expect(findVaultFileMention(text, 8, 10)).toBeNull()
    const mention = findVaultFileMention(text, 10, 10)
    expect(mention).not.toBeNull()
    expect(removeVaultFileMention(text, mention!)).toBe('Read , then summarize')
  })
})

describe('IME key detection', () => {
  it('protects Enter with native composition or a legacy IME key code', () => {
    const enter = { key: 'Enter', isComposing: false, keyCode: 13 }
    expect(isImeKey(enter)).toBe(false)
    expect(isImeKey({ ...enter, isComposing: true })).toBe(true)
    expect(isImeKey({ ...enter, keyCode: 229 })).toBe(true)
    expect(isImeKey({ ...enter, key: 'Process' })).toBe(true)
  })
})

describe('vault file attachment types', () => {
  it.each(['note.md', 'sample.JSON', 'data.csv', 'READ ME.txt'])(
    'allows text file %j',
    (file) => expect(isTextAttachmentName(file)).toBe(true),
  )

  it.each(['image.png', 'spec.pdf', 'binary.md.exe', 'canvas.canvas'])(
    'does not mistake %j for text',
    (file) => expect(isTextAttachmentName(file)).toBe(false),
  )
})
