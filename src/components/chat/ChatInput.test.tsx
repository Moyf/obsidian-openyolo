/** @jest-environment jsdom */
import { act } from 'react'
import { type Root, createRoot } from 'react-dom/client'

import type { SlashSkill } from '../../core/acp/userSkills'

import ChatInput from './ChatInput'
import {
  type EditorSelectionSnapshot,
  EditorSelectionStore,
} from './editorSelection'
import { visibleDraftText } from './skillReferences'

const vaultFiles = [
  'Ideas/Shared.md',
  'Work/Shared.md',
  'Work/data.csv',
  'Work/spec.pdf',
  'Work/photo.png',
].map((path) => {
  const [parent, name] = path.split('/')
  const [basename, extension] = name.split('.')
  return { path, name, basename, extension, parent: { path: parent } }
})
let activeFile: (typeof vaultFiles)[number] | null = null
const settings = { attachCurrentNote: false }
const app = {
  vault: {
    getFiles: jest.fn(() => vaultFiles),
    getFileByPath: (path: string) =>
      vaultFiles.find((file) => file.path === path) ?? null,
  },
}

jest.mock('../../contexts/app-context', () => ({
  useApp: () => app,
}))
jest.mock('../../contexts/input-history-context', () => ({
  useInputHistory: () => ({ getEntries: () => [] }),
}))
jest.mock('../../contexts/language-context', () => ({
  useLanguage: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}))
jest.mock('../../contexts/settings-context', () => ({
  useSettings: () => ({ settings }),
}))
jest.mock('./NotePicker', () => ({ NotePicker: () => null }))
jest.mock('./selects', () => ({
  ConfigOptionSelect: () => null,
  ModeSelect: () => null,
  findConfigOption: () => null,
}))
jest.mock('./useActiveFile', () => ({ useActiveFile: () => activeFile }))

describe('chat composer', () => {
  let host: HTMLDivElement
  let root: Root
  let textarea: HTMLTextAreaElement
  let readers: FileReader[]
  let selectionSource: EditorSelectionStore
  let readLatest: (() => void) | undefined
  const loadSkills = jest.fn(async (): Promise<SlashSkill[]> => [
    { id: 'compact', name: 'Synthetic compact skill', scope: 'vault' },
    { id: 'Review', name: 'Synthetic review skill' },
  ])
  const submit = jest.fn<Promise<'accepted' | 'failed'>, unknown[]>(
    async () => 'accepted',
  )

  function render(loader = loadSkills as () => Promise<SlashSkill[]>) {
    root.render(
      <ChatInput
        running={false}
        disabled={false}
        commands={[{ name: 'compact', description: 'Compact the session' }]}
        loadSkills={loader}
        mode={null}
        configOptions={[]}
        onModeChange={jest.fn()}
        onConfigOptionChange={jest.fn()}
        onSubmit={submit}
        onCancel={jest.fn()}
        selectionSource={selectionSource}
      />,
    )
  }

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    Object.defineProperty(HTMLElement.prototype, 'setCssProps', {
      configurable: true,
      value: jest.fn(),
    })
    Object.defineProperties(URL, {
      createObjectURL: {
        configurable: true,
        value: jest
          .fn()
          .mockReturnValueOnce('blob:first')
          .mockReturnValueOnce('blob:second'),
      },
      revokeObjectURL: { configurable: true, value: jest.fn() },
    })
    readers = []
    readLatest = undefined
    selectionSource = new EditorSelectionStore(() => readLatest?.())
    jest
      .spyOn(FileReader.prototype, 'readAsDataURL')
      .mockImplementation(function (this: FileReader) {
        readers.push(this)
      })
    submit.mockClear()
    app.vault.getFiles.mockClear()
    settings.attachCurrentNote = false
    activeFile = null
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => render())
    textarea = host.querySelector('textarea')!
    await act(async () => changeDraft('Test image attachment'))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    jest.restoreAllMocks()
  })

  const sendButton = () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!

  const options = () =>
    Array.from(host.querySelectorAll<HTMLButtonElement>('[role="option"]'))

  function changeDraft(value: string, caret = value.length) {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(textarea, value)
    textarea.setSelectionRange(caret, caret)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function pressKey(key: string, init?: KeyboardEventInit) {
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    )
  }

  function pasteImages(...names: string[]) {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    const items = names.map((name) => ({
      type: 'image/png',
      getAsFile: () => new File(['img'], name, { type: 'image/png' }),
    }))
    Object.defineProperty(event, 'clipboardData', { value: { items } })
    textarea.dispatchEvent(event)
  }

  function finishImage(reader: FileReader, data: string) {
    Object.defineProperty(reader, 'result', {
      value: `data:image/png;base64,${data}`,
    })
    reader.dispatchEvent(new Event('load'))
  }

  function pressEnter() {
    pressKey('Enter')
  }

  const snapshot = {
    path: 'Editor/Unsaved.md',
    text: '  unsaved\n末尾  ',
    lines: [2, 3] as const,
  }
  const selectionChip = () =>
    host.querySelector('.yolo-acp-note-chip.is-selection')
  const selectionToggle = () =>
    selectionChip()?.querySelector<HTMLButtonElement>(
      '.yolo-acp-note-chip__toggle',
    )
  const currentChip = () =>
    host.querySelector<HTMLButtonElement>(
      '.yolo-acp-note-chip.is-current .yolo-acp-note-chip__toggle',
    )

  it('updates the preview without moving composer focus or submitting, and consumes only the accepted selection', async () => {
    await act(async () => changeDraft(''))
    await act(async () => selectionSource.update(snapshot))
    expect(textarea.value).toBe('')
    expect(textarea.selectionStart).toBe(0)
    expect(selectionToggle()?.textContent).toBe('[L2-3] unsaved 末尾')
    expect(selectionToggle()?.getAttribute('aria-label')).toBe('unsaved 末尾')
    const labelId = selectionToggle()?.getAttribute('aria-labelledby')
    expect(labelId && document.getElementById(labelId)?.textContent).toBe(
      'Selected text [L2-3]',
    )
    expect(selectionChip()?.querySelector('[title]')).toBeNull()
    expect(sendButton().disabled).toBe(true)
    await act(async () => pressEnter())
    expect(submit).not.toHaveBeenCalled()

    await act(async () => {
      textarea.blur()
      changeDraft('Explain')
    })
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith('Explain', [], [], snapshot)
    expect(textarea.value).toBe('')
    expect(selectionChip()).toBeNull()
    await act(async () => selectionSource.update({ ...snapshot }))
    expect(selectionChip()).toBeNull()
    const next = { path: 'Editor/Another.md', text: 'fresh selection' }
    await act(async () => selectionSource.update(next))
    expect(selectionToggle()?.textContent).toBe('fresh sele…')
    expect(selectionToggle()?.getAttribute('aria-label')).toBe(
      'fresh selection',
    )
    await act(async () => changeDraft('Next'))
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith('Next', [], [], next)
  })

  it('keeps the selection when a submission fails and is retried', async () => {
    submit.mockResolvedValueOnce('failed')
    await act(async () => changeDraft('Keep my draft'))
    await act(async () => selectionSource.update(snapshot))
    await act(async () => pressEnter())
    expect(textarea.value).toBe('Keep my draft')
    expect(selectionChip()).not.toBeNull()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledTimes(2)
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0])
    expect(textarea.value).toBe('')
  })

  it('uses a compact visible prefix and a longer path-free tooltip for long selections', async () => {
    const previewStart = '我👩🏽‍💻'
    const excerpt = `${previewStart}${'文'.repeat(60)}`
    await act(async () =>
      selectionSource.update({
        path: 'Private/Long.md',
        text: excerpt,
        lines: [12, 12],
      }),
    )
    const toggle = selectionToggle()
    expect(toggle?.textContent).toBe(`[L12] ${previewStart}${'文'.repeat(8)}…`)
    expect(toggle?.getAttribute('aria-label')).toBe(
      `${previewStart}${'文'.repeat(38)}…`,
    )
    expect(toggle?.closest('[title]')).toBeNull()
    const labelId = toggle?.getAttribute('aria-labelledby')
    expect(labelId && document.getElementById(labelId)?.textContent).toBe(
      'Selected text [L12]',
    )
  })

  it('groups only available auto context before attachments and keeps exclusion distinct from a pending submission', async () => {
    settings.attachCurrentNote = true
    activeFile = vaultFiles[0]
    await act(async () => render())
    const group = () => host.querySelector('.yolo-acp-auto-context')
    const current = currentChip()?.parentElement
    expect([...group()!.children]).toEqual([current])

    await act(async () => selectionSource.update(snapshot))
    expect([...group()!.children]).toEqual([current, selectionChip()])

    await act(async () => changeDraft('Review @work/data'))
    await act(async () => pressEnter())
    const attachment = group()?.nextElementSibling
    expect(
      attachment?.querySelector('.yolo-acp-note-chip__name')?.textContent,
    ).toBe('data.csv')

    activeFile = null
    await act(async () => render())
    expect([...group()!.children]).toEqual([selectionChip()])
    expect(group()?.nextElementSibling).toBe(attachment)
    await act(async () => selectionToggle()?.click())
    expect(selectionChip()?.getAttribute('data-included')).toBe('false')

    let complete!: (result: 'failed') => void
    submit.mockReturnValueOnce(new Promise((resolve) => (complete = resolve)))
    await act(async () => pressEnter())
    expect(selectionToggle()?.disabled).toBe(true)
    expect(selectionToggle()?.getAttribute('aria-pressed')).toBe('false')
    expect(attachment?.getAttribute('data-included')).toBe('true')
    const toggle = attachment?.querySelector<HTMLButtonElement>(
      '.yolo-acp-note-chip__toggle',
    )
    expect(toggle?.disabled).toBe(true)
    expect(toggle?.getAttribute('aria-pressed')).toBe('true')
    expect(submit).toHaveBeenCalledWith(
      'Review',
      [],
      [{ path: 'Work/data.csv', name: 'data.csv' }],
    )
    await act(async () => complete('failed'))

    await act(async () => selectionSource.update(null))
    expect(group()).toBeNull()
    expect(attachment).toBe(
      host.querySelector('.yolo-chat-user-input-files')?.firstElementChild,
    )
  })

  it('keeps the selection toggle off across reselection and explicit clear independently of the whole note', async () => {
    submit.mockResolvedValueOnce('failed')
    activeFile = vaultFiles[0]
    settings.attachCurrentNote = true
    const literal = 'literal {selection}'
    await act(async () => changeDraft(literal, 3))
    textarea.setSelectionRange(3, 6)
    await act(async () => selectionSource.update(snapshot))
    expect(currentChip()?.parentElement?.nextElementSibling).toBe(
      selectionChip(),
    )
    expect(selectionChip()?.querySelectorAll('button')).toHaveLength(1)
    expect(
      currentChip()?.parentElement?.querySelectorAll('button'),
    ).toHaveLength(1)
    expect(currentChip()?.textContent).toBe('Shared')
    expect(currentChip()?.getAttribute('aria-label')).toBe('Ideas/Shared.md')
    expect(currentChip()?.closest('[title]')).toBeNull()
    const labelId = currentChip()?.getAttribute('aria-labelledby')
    expect(labelId && document.getElementById(labelId)?.textContent).toBe(
      'Current document: Shared',
    )
    expect(textarea.value).toBe(literal)
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([3, 6])
    await act(async () => selectionToggle()?.click())
    await act(async () => selectionSource.update(null))
    expect(selectionChip()).toBeNull()
    const next = { path: 'Other.md', text: 'new text' }
    await act(async () => selectionSource.update(next))
    expect(selectionToggle()?.getAttribute('aria-pressed')).toBe('false')
    expect(selectionToggle()?.textContent).toBe('new text')
    expect(currentChip()?.getAttribute('aria-pressed')).toBe('true')
    expect(textarea.value).toBe(literal)
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([3, 6])
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      literal,
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
    )
    await act(async () => selectionToggle()?.click())
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith(
      literal,
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
      next,
    )
  })

  it('re-reads at explicit send and freezes the exact source and excerpt against later updates', async () => {
    await act(async () => selectionSource.update(snapshot))
    const newest: EditorSelectionSnapshot = {
      path: 'Editor/Latest.md',
      text: '\t changed in memory\n尾 ',
      lines: [5, 6],
    }
    readLatest = () => selectionSource.update(newest)
    let accept!: (result: 'accepted') => void
    submit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve
        }),
    )
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith('Test image attachment', [], [], newest)
    readLatest = undefined
    await act(async () => selectionSource.update(snapshot))
    await act(async () => accept('accepted'))
    expect(selectionToggle()?.textContent).toBe('[L2-3] unsaved 末尾')
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('omits a stale preview if the source clears before its next frame', async () => {
    await act(async () => selectionSource.update(snapshot))
    readLatest = () => selectionSource.update(null)
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith('Test image attachment', [], [])
    expect(selectionChip()).toBeNull()
  })

  it('resets a muted selection after acceptance without reattaching the same range', async () => {
    await act(async () => selectionSource.update(snapshot))
    await act(async () => selectionToggle()?.click())
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith('Test image attachment', [], [])
    await act(async () => selectionSource.update({ ...snapshot }))
    expect(selectionChip()).toBeNull()

    await act(async () => changeDraft('New draft'))
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith('New draft', [], [])
    await act(async () => selectionSource.update({ ...snapshot }, true))
    expect(selectionToggle()?.getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps selection when the whole note is removed or automatic attachment is disabled', async () => {
    activeFile = vaultFiles[0]
    settings.attachCurrentNote = true
    await act(async () => changeDraft('Use {selection} literally'))
    await act(async () => selectionSource.update(snapshot))
    await act(async () => currentChip()?.click())
    expect(currentChip()?.getAttribute('aria-pressed')).toBe('false')
    expect(selectionChip()).not.toBeNull()
    settings.attachCurrentNote = false
    await act(async () => changeDraft('Use {selection} literally!'))
    expect(selectionChip()).not.toBeNull()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'Use {selection} literally!',
      [],
      [],
      snapshot,
    )
  })

  it('keeps separate current note and @ attachments, and blocks IME Enter before slash completion', async () => {
    activeFile = vaultFiles[0]
    settings.attachCurrentNote = true
    await act(async () => changeDraft(''))
    await act(async () => selectionSource.update(snapshot))
    await act(async () => {
      textarea.dispatchEvent(
        new CompositionEvent('compositionstart', { bubbles: true }),
      )
      changeDraft('/compa')
      pressEnter()
    })
    expect(textarea.value).toBe('/compa')
    expect(submit).not.toHaveBeenCalled()
    await act(async () => {
      textarea.dispatchEvent(
        new CompositionEvent('compositionend', { bubbles: true }),
      )
    })
    await act(async () => pressEnter())
    expect(textarea.value).toBe('/compact ')
    await act(async () => changeDraft('/compact @data'))
    await act(async () => pressEnter())
    expect(textarea.value).toBe('/compact ')
    expect(submit).not.toHaveBeenCalled()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      '/compact',
      [],
      [
        { path: 'Ideas/Shared.md', name: 'Shared' },
        { path: 'Work/data.csv', name: 'data.csv' },
      ],
      snapshot,
    )
  })

  it('waits for every queued image before allowing either submission path', async () => {
    await act(async () => pasteImages('first.png', 'second.png'))
    expect(sendButton().disabled).toBe(true)
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'chat.imageReading',
    )
    await act(async () => {
      sendButton().click()
      pressEnter()
    })
    expect(submit).not.toHaveBeenCalled()

    await act(async () => finishImage(readers[0], 'Zmlyc3Q='))
    expect(sendButton().disabled).toBe(true)

    await act(async () => finishImage(readers[1], 'c2Vjb25k'))
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(sendButton().disabled).toBe(false)
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledWith(
      'Test image attachment',
      [
        expect.objectContaining({ data: 'Zmlyc3Q=' }),
        expect.objectContaining({ data: 'c2Vjb25k' }),
      ],
      [],
    )
  })

  it('releases the send button and shows the read error when the image fails', async () => {
    await act(async () => pasteImages('failed.png'))
    expect(sendButton().disabled).toBe(true)
    await act(async () => readers[0].dispatchEvent(new Event('error')))
    expect(sendButton().disabled).toBe(false)
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'Could not read the selected image.',
    )
    expect(submit).not.toHaveBeenCalled()
  })

  it('distinguishes duplicate names by parent path and dedupes selections by full path', async () => {
    expect(app.vault.getFiles).not.toHaveBeenCalled()
    const text = 'Compare @shared with the plan'
    await act(async () => changeDraft(text, text.indexOf(' with')))
    expect(options().map((option) => option.title)).toEqual([
      'Ideas/Shared.md',
      'Work/Shared.md',
    ])
    expect(options().map((option) => option.textContent)).toEqual([
      'Shared.mdIdeas',
      'Shared.mdWork',
    ])
    await act(async () => pressKey('ArrowDown'))
    expect(options()[1].getAttribute('aria-selected')).toBe('true')
    await act(async () => pressKey('ArrowUp'))
    expect(options()[0].getAttribute('aria-selected')).toBe('true')
    await act(async () => pressKey('ArrowDown'))
    await act(async () => pressEnter())
    expect(textarea.value).toBe('Compare  with the plan')
    expect(textarea.selectionStart).toBe('Compare '.length)
    expect(submit).not.toHaveBeenCalled()

    await act(async () => changeDraft('Compare @work/shared'))
    await act(async () => pressEnter())
    await act(async () => changeDraft('Compare @ideas/shared'))
    await act(async () => options()[0].click())
    const chips = () => Array.from(host.querySelectorAll('.yolo-acp-note-chip'))
    expect(
      chips().map((chip) =>
        chip
          .querySelector('.yolo-acp-note-chip__toggle')
          ?.getAttribute('aria-label'),
      ),
    ).toEqual(['Work/Shared.md', 'Ideas/Shared.md'])
    await act(async () => chips()[0].querySelector('button')!.click())
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'Compare',
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
    )
  })

  it('keeps explicit @ context independent of the reversible current note, without duplicating payload', async () => {
    activeFile = vaultFiles[0]
    settings.attachCurrentNote = true
    submit.mockResolvedValueOnce('failed').mockResolvedValueOnce('failed')
    await act(async () => changeDraft('Review @ideas/shared'))
    await act(async () => pressEnter())
    expect(host.querySelectorAll('.yolo-acp-note-chip')).toHaveLength(2)
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'Review',
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
    )
    await act(async () => currentChip()?.click())
    await act(async () => pressEnter())
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0])
    expect(currentChip()?.getAttribute('aria-pressed')).toBe('false')

    activeFile = vaultFiles[1]
    await act(async () => changeDraft('Retry'))
    expect(currentChip()?.getAttribute('aria-pressed')).toBe('false')
    expect(currentChip()?.getAttribute('aria-label')).toContain(
      'Work/Shared.md',
    )
    await act(async () => currentChip()?.click())
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith(
      'Retry',
      [],
      [
        { path: 'Work/Shared.md', name: 'Shared' },
        { path: 'Ideas/Shared.md', name: 'Shared' },
      ],
    )
    await act(async () => currentChip()?.click())
    await act(async () => changeDraft('Send muted'))
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith(
      'Send muted',
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
    )
    expect(currentChip()?.getAttribute('aria-pressed')).toBe('true')
    expect(settings.attachCurrentNote).toBe(true)
  })

  it('mixes path-only and text mentions with a pasted image, deduping by path', async () => {
    await act(async () => changeDraft('Review @work/data'))
    await act(async () => pressEnter())
    await act(async () => changeDraft('Review @work/spec'))
    expect(options()[0].getAttribute('aria-disabled')).toBeNull()
    expect(options()[0].getAttribute('aria-label')).toBe(
      'Work/spec.pdf (Path only)',
    )
    expect(options()[0].textContent).toContain('Path only')
    await act(async () => options()[0].click())
    await act(async () => changeDraft('Review @work/spec'))
    await act(async () => pressEnter())
    expect(submit).not.toHaveBeenCalled()
    expect(host.querySelectorAll('.yolo-acp-note-chip')).toHaveLength(2)
    expect(textarea.value).toBe('Review ')

    await act(async () => changeDraft('Review @work/photo'))
    await act(async () => pressKey('Escape'))
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(textarea.value).toBe('Review @work/photo')
    await act(async () => changeDraft('Review @photo'))
    await act(async () => pressEnter())
    const pathIcons = host.querySelectorAll('.yolo-acp-note-chip__path-icon')
    expect(pathIcons).toHaveLength(2)
    for (const icon of pathIcons) {
      expect(icon.getAttribute('aria-hidden')).toBe('true')
      const button = icon.closest('button')!
      expect(button.textContent).not.toContain('Path only')
      expect(
        button.getAttribute('aria-description') ??
          button.getAttribute('aria-label'),
      ).toContain('Path only')
      const labelId = button.getAttribute('aria-labelledby')
      expect(
        labelId && document.getElementById(labelId)?.textContent,
      ).toContain('Path only')
      expect(button.hasAttribute('title')).toBe(false)
      expect(button.querySelector('[title], title')).toBeNull()
    }
    expect(readers).toHaveLength(0)

    await act(async () => pasteImages('clipboard.png'))
    expect(readers).toHaveLength(1)
    await act(async () => finishImage(readers[0], 'aW1n'))
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'Review',
      [expect.objectContaining({ data: 'aW1n' })],
      [
        { path: 'Work/data.csv', name: 'data.csv' },
        { kind: 'vault-path', path: 'Work/spec.pdf' },
        { kind: 'vault-path', path: 'Work/photo.png' },
      ],
    )
    expect(textarea.value).toBe('')
    expect(
      host.querySelectorAll('.yolo-acp-note-chip__path-icon'),
    ).toHaveLength(2)
  })

  it('keeps the path-only draft on failure and prevents mixing it with a slash command', async () => {
    await act(async () => changeDraft('@spec'))
    await act(async () => pressEnter())
    expect(textarea.value).toBe('')
    expect(sendButton().disabled).toBe(true)

    await act(async () => changeDraft('Review'))
    submit.mockResolvedValueOnce('failed')
    await act(async () => pressEnter())
    expect(textarea.value).toBe('Review')
    const remove = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove attachment: Work/spec.pdf (Path only)"]',
    )!
    expect(remove).not.toBeNull()

    await act(async () => changeDraft('  /compact'))
    expect(sendButton().disabled).toBe(true)
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Disable or remove path-only attachments',
    )
    await act(async () => pressKey('Escape'))
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledTimes(1)
    const toggle = remove.parentElement?.querySelector<HTMLButtonElement>(
      '.yolo-acp-note-chip__toggle',
    )
    await act(async () => toggle?.click())
    expect(sendButton().disabled).toBe(false)
    expect(host.querySelector('[role="status"]')).toBeNull()
    submit.mockResolvedValueOnce('failed')
    await act(async () => sendButton().click())
    expect(submit).toHaveBeenLastCalledWith('/compact', [], [])
    await act(async () => toggle?.click())
    expect(sendButton().disabled).toBe(true)
    await act(async () => remove.click())
    expect(host.querySelector('.yolo-acp-note-chip')).toBeNull()
    expect(document.activeElement).toBe(textarea)
    await act(async () => sendButton().click())
    expect(submit).toHaveBeenLastCalledWith('/compact', [], [])
  })

  it('toggles removable vault, path-only and external chips without losing deduplication or sending', async () => {
    const attachMentions = async () => {
      for (const query of ['@work/data', '@work/spec']) {
        await act(async () => changeDraft(`Review ${query}`))
        await act(async () => pressEnter())
      }
    }
    const addExternal = () => {
      const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
      const file = new File(['synthetic'], 'outside.txt', {
        type: 'text/plain',
      })
      Object.defineProperty(file, 'path', { value: 'C:/qa/outside.txt' })
      Object.defineProperty(input, 'files', {
        value: [file],
        configurable: true,
      })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    const toggles = () =>
      Array.from(
        host.querySelectorAll<HTMLButtonElement>('.yolo-acp-note-chip__toggle'),
      )
    await attachMentions()
    await act(async () => addExternal())
    expect(toggles()).toHaveLength(3)
    await act(async () => toggles().forEach((button) => button.click()))
    expect(
      toggles().map((button) => button.getAttribute('aria-pressed')),
    ).toEqual(['false', 'false', 'false'])
    await attachMentions()
    await act(async () => addExternal())
    expect(toggles()).toHaveLength(3)
    expect(
      toggles().every(
        (button) => button.getAttribute('aria-pressed') === 'false',
      ),
    ).toBe(true)
    expect(submit).not.toHaveBeenCalled()
    submit.mockResolvedValueOnce('failed').mockResolvedValueOnce('failed')
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith('Review', [], [])

    await act(async () => toggles().forEach((button) => button.click()))
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith(
      'Review',
      [],
      [
        { path: 'Work/data.csv', name: 'data.csv' },
        { path: 'C:/qa/outside.txt', name: 'outside.txt', absolute: true },
        { kind: 'vault-path', path: 'Work/spec.pdf' },
      ],
    )
    const dataChip = toggles()[0].parentElement!
    const toggleListener = jest.fn()
    toggles()[0].addEventListener('click', toggleListener)
    await act(async () =>
      dataChip
        .querySelector<HTMLButtonElement>('.yolo-acp-note-chip__remove')
        ?.click(),
    )
    expect(toggleListener).not.toHaveBeenCalled()
    expect(dataChip.isConnected).toBe(false)
    expect(toggles()).toHaveLength(2)
  })

  it('leaves Enter to the IME and does not send or select until composition ends', async () => {
    await act(async () => changeDraft('Review @work/spec'))
    await act(async () => pressKey('Enter', { isComposing: true }))
    expect(host.querySelector('.yolo-acp-note-chip')).toBeNull()
    await act(async () => {
      textarea.dispatchEvent(
        new CompositionEvent('compositionstart', { bubbles: true }),
      )
      changeDraft('Review @work/spe')
      pressEnter()
    })
    expect(options()).toHaveLength(0)
    expect(submit).not.toHaveBeenCalled()
    await act(async () =>
      textarea.dispatchEvent(
        new CompositionEvent('compositionend', { bubbles: true }),
      ),
    )
    expect(options()).toHaveLength(1)
    await act(async () => pressEnter())
    expect(submit).not.toHaveBeenCalled()
    expect(host.querySelector('.yolo-acp-note-chip__name')?.textContent).toBe(
      'spec.pdf',
    )
  })

  it('still uses slash selection as draft text, not an attachment', async () => {
    await act(async () => changeDraft('/com'))
    expect(host.querySelector('[role="option"]')?.textContent).toContain(
      '/compact',
    )
    await act(async () => pressEnter())
    expect(textarea.value).toBe('/compact ')
    expect(host.querySelector('.yolo-acp-note-chip')).toBeNull()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith('/compact', [], [])
  })

  it('groups same-name entries at the head and inserts a skill without running a command', async () => {
    await act(async () => changeDraft('/comp'))
    expect(
      [...host.querySelectorAll('[role="group"]')].map((group) =>
        group.getAttribute('aria-label'),
      ),
    ).toEqual(['chat.slashCommands', 'chat.slashSkills'])
    expect(options()[0].textContent).not.toContain('chat.slashVaultScope')
    expect(options()[1].textContent).toContain('chat.slashVaultScope')
    await act(async () => pressKey('ArrowDown'))
    expect(options()[1].getAttribute('aria-selected')).toBe('true')
    await act(async () => pressKey('Tab'))
    expect(visibleDraftText(textarea.value)).toBe('/compact ')
    expect(textarea.selectionStart).toBe(textarea.value.length)
    expect(host.querySelector('.yolo-acp-skill-mark')?.textContent).toBe(
      '/compact',
    )
    expect(submit).not.toHaveBeenCalled()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      '/compact',
      [],
      [],
      undefined,
      ['compact'],
      true,
    )
  })

  it('allows a chosen leading skill with path-only context, but does not mark another typed occurrence', async () => {
    await act(async () => changeDraft('Question @work/spec'))
    await act(async () => pressEnter())
    await act(async () => changeDraft('/comp'))
    await act(async () => options()[1].click())
    await act(async () => changeDraft(`${textarea.value}/compact`))
    await act(async () => pressKey('Escape'))
    expect(host.querySelectorAll('.yolo-acp-skill-mark')).toHaveLength(1)
    expect(sendButton().disabled).toBe(false)
    expect(submit).not.toHaveBeenCalled()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      '/compact /compact',
      [],
      [{ kind: 'vault-path', path: 'Work/spec.pdf' }],
      undefined,
      ['compact'],
      true,
    )
  })

  it('marks an actual inline skill pick after Chinese text, not a manually typed ID', async () => {
    const loader = async (): Promise<SlashSkill[]> => [
      { id: 'about-my-vault', name: 'About my vault' },
    ]
    await act(async () => render(loader))
    await act(async () => changeDraft('我的 /about-my-vault'))
    expect(host.querySelector('.yolo-acp-skill-mark')).toBeNull()
    await act(async () => options()[0].click())
    expect(visibleDraftText(textarea.value)).toBe('我的 /about-my-vault ')
    expect(textarea.selectionStart).toBe(textarea.value.length)
    const mark = host.querySelector('.yolo-acp-skill-mark')
    expect(mark?.textContent).toBe('/about-my-vault')
    expect(mark?.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(submit).not.toHaveBeenCalled()
  })

  it('hides the previous catalog and ignores late results after a session switch', async () => {
    await act(async () => changeDraft('/rev'))
    expect(options()[0].textContent).toContain('Synthetic review skill')

    let resolveOld!: (items: SlashSkill[]) => void
    let resolveNew!: (items: SlashSkill[]) => void
    await act(async () =>
      render(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve
          }),
      ),
    )
    expect(options()).toHaveLength(0)
    await act(async () =>
      render(
        () =>
          new Promise((resolve) => {
            resolveNew = resolve
          }),
      ),
    )
    await act(async () =>
      resolveNew([{ id: 'review-new', name: 'New Vault', scope: 'vault' }]),
    )
    await act(async () =>
      resolveOld([{ id: 'review-old', name: 'Stale Vault', scope: 'vault' }]),
    )
    expect(options().map((option) => option.textContent)).toEqual([
      '/review-new · New Vault · chat.slashVaultScope',
    ])
    expect(submit).not.toHaveBeenCalled()
  })

  it('keeps text and path-only mentions with an exact selection when adding or deleting an inline skill', async () => {
    await act(async () => selectionSource.update(snapshot))
    const original = 'first\nuse /review afterward'
    await act(async () => changeDraft(original, original.indexOf('view')))
    expect(host.querySelector('[aria-label="chat.slashCommands"]')).toBeNull()
    await act(async () => pressEnter())
    const tokenEnd = textarea.value.indexOf(' afterward')
    expect(visibleDraftText(textarea.value)).toBe(
      'first\nuse /Review afterward',
    )
    expect(textarea.selectionStart).toBe(tokenEnd)
    await act(async () => changeDraft(`${textarea.value} @data`))
    await act(async () => pressEnter())
    await act(async () => changeDraft(`${textarea.value}@spec`))
    await act(async () => pressEnter())
    expect(submit).not.toHaveBeenCalled()
    submit.mockResolvedValueOnce('failed')
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'first\nuse /Review afterward',
      [],
      [
        { path: 'Work/data.csv', name: 'data.csv' },
        { kind: 'vault-path', path: 'Work/spec.pdf' },
      ],
      snapshot,
      ['Review'],
      false,
    )
    textarea.setSelectionRange(tokenEnd, tokenEnd)
    await act(async () => pressKey('Backspace'))
    expect(textarea.value).toBe('first\nuse  afterward ')
    expect(host.querySelector('mark')).toBeNull()
    expect(textarea.selectionStart).toBe('first\nuse '.length)
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith(
      'first\nuse  afterward',
      [],
      [
        { path: 'Work/data.csv', name: 'data.csv' },
        { kind: 'vault-path', path: 'Work/spec.pdf' },
      ],
      snapshot,
    )
  })

  it('cancels without mutation, reopens at the moved caret, and leaves composition keys alone', async () => {
    await act(async () => changeDraft('first\nuse /review later'))
    expect(options()).toHaveLength(0)
    await act(async () => {
      const caret = textarea.value.indexOf(' later')
      textarea.setSelectionRange(caret, caret)
      textarea.click()
    })
    expect(options()).toHaveLength(1)
    await act(async () => pressKey('Escape'))
    expect(options()).toHaveLength(0)
    expect(textarea.value).toBe('first\nuse /review later')
    await act(async () => {
      changeDraft('first\nuse /re')
      textarea.dispatchEvent(
        new CompositionEvent('compositionstart', { bubbles: true }),
      )
      pressEnter()
    })
    expect(options()).toHaveLength(0)
    expect(submit).not.toHaveBeenCalled()
    await act(async () =>
      textarea.dispatchEvent(
        new CompositionEvent('compositionend', { bubbles: true }),
      ),
    )
    expect(options()).toHaveLength(1)
    await act(async () => options()[0].click())
    expect(visibleDraftText(textarea.value)).toBe('first\nuse /Review ')
  })
})
