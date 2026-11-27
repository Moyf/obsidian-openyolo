import { skillPrompt, skillReferences, slashAtCaret } from './skillReferences'

describe('inline slash token', () => {
  it('finds the word under the caret and consumes its suffix, not the draft suffix', () => {
    expect(slashAtCaret('/exa', 4, 4)).toEqual({
      start: 0,
      end: 4,
      query: 'exa',
    })
    expect(slashAtCaret('line one\n  /ReView suffix', 14, 14)).toEqual({
      start: 11,
      end: 18,
      query: 're',
    })
    expect(slashAtCaret('line\n /', 7, 7)).toEqual({
      start: 6,
      end: 7,
      query: '',
    })
  })

  it.each([
    'https://example/rev',
    'path/rev',
    './rev',
    'D:\\path/rev',
    'use /repo/file',
    'use /repo\\file',
    'use //host',
  ])('does not open a picker in %s', (text) => {
    for (let caret = 0; caret <= text.length; caret++) {
      expect(slashAtCaret(text, caret, caret)).toBeNull()
    }
  })

  it('does not query a selection', () => {
    expect(slashAtCaret('use /rev', 5, 8)).toBeNull()
  })

  it('keeps only complete picked tokens, and requests exact IDs as ordinary prose', () => {
    const text = '/review [skill:Review]\n[skill:review] [skill:Other]'
    const refs = skillReferences(text, new Set(['Review', 'Other']))
    expect(refs.map(({ id }) => id)).toEqual(['Review', 'Other'])
    expect(text.slice(refs[1].start, refs[1].end)).toBe('[skill:Other]')
    expect(skillPrompt(text, ['Review', 'Other', 'Review'])).toBe(
      `${text}\n\nUse the OpenCode skill tool to load the referenced skill ID(s) exactly as written: "Review", "Other".`,
    )
    expect(skillPrompt('/review', [])).toBe('/review')
    expect(skillPrompt('[skill:Review]', ['Review'])).not.toMatch(/^\//)
  })
})
