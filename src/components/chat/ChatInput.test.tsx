/** @jest-environment jsdom */
import { act } from 'react'
import { type Root, createRoot } from 'react-dom/client'

import ChatInput from './ChatInput'
import { EditorSelectionInbox } from './editorSelection'

const vaultFiles = [
  'Ideas/Shared.md',
  'Work/Shared.md',
  'Work/data.csv',
  'Work/spec.pdf',
].map((path) => {
  const [parent, name] = path.split('/')
  const [basename, extension] = name.split('.')
  return { path, name, basename, extension, parent: { path: parent } }
})
let activeFile: (typeof vaultFiles)[number] | null = null
const settings = { attachCurrentNote: false }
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
  let selectionInbox: EditorSelectionInbox
  const submit = jest.fn<Promise<'accepted' | 'failed'>, unknown[]>(
    async () => 'accepted',
  )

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
    selectionInbox = new EditorSelectionInbox()
    jest
      .spyOn(FileReader.prototype, 'readAsDataURL')
      .mockImplementation(function (this: FileReader) {
        readers.push(this)
      })
    submit.mockClear()
    settings.attachCurrentNote = false
    activeFile = null
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root.render(
        <ChatInput
          running={false}
          disabled={false}
          commands={[]}
          mode={null}
          configOptions={[]}
          onModeChange={jest.fn()}
          onConfigOptionChange={jest.fn()}
          onSubmit={submit}
          onCancel={jest.fn()}
          selectionInbox={selectionInbox}
        />,
      )
    })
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
  const currentChip = () => host.querySelector('.yolo-acp-note-chip.is-current')

  it('captures once from an empty draft, preserves the exact snapshot, and never submits on open', async () => {
    await act(async () => changeDraft(''))
    await act(async () => selectionInbox.offer({ snapshot, explicit: false }))
    expect(textarea.value).toBe('')
    expect(textarea.selectionStart).toBe(0)
    expect(selectionChip()?.textContent).toContain(
      'Selected text · Unsaved.md · L2–3',
    )
    expect(sendButton().disabled).toBe(true)
    await act(async () => pressEnter())
    expect(submit).not.toHaveBeenCalled()

    await act(async () => {
      textarea.blur()
      activeFile = vaultFiles[1]
      selectionInbox.offer({
        snapshot: { path: activeFile.path, text: 'later' },
        explicit: true,
      })
      changeDraft('Explain')
    })
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith('Explain', [], [], snapshot)
    expect(textarea.value).toBe('')
    expect(selectionChip()).toBeNull()
    const next = { path: 'Editor/Another.md', text: 'fresh selection' }
    await act(async () =>
      selectionInbox.offer({ snapshot: next, explicit: false }),
    )
    expect(selectionChip()?.textContent).toBe('Selected text · Another.md')
    await act(async () => changeDraft('Next'))
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith('Next', [], [], next)
  })

  it('keeps the selection when a submission fails and is retried', async () => {
    submit.mockResolvedValueOnce('failed')
    await act(async () => changeDraft('Keep my draft'))
    await act(async () => selectionInbox.offer({ snapshot, explicit: true }))
    await act(async () => pressEnter())
    expect(textarea.value).toBe('Keep my draft')
    expect(selectionChip()).not.toBeNull()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledTimes(2)
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0])
    expect(textarea.value).toBe('')
  })

  it('preserves draft and caret, and removing selection leaves the whole note and prevents recapture', async () => {
    activeFile = vaultFiles[0]
    settings.attachCurrentNote = true
    const literal = 'literal {selection}'
    await act(async () => changeDraft(literal, 3))
    textarea.setSelectionRange(3, 6)
    await act(async () => selectionInbox.offer({ snapshot, explicit: false }))
    expect(selectionChip()).toBeNull()
    await act(async () => selectionInbox.offer({ snapshot, explicit: true }))
    expect(currentChip()?.nextElementSibling).toBe(selectionChip())
    expect(textarea.value).toBe(literal)
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([3, 6])
    await act(async () => selectionChip()?.querySelector('button')?.click())
    await act(async () => selectionInbox.offer({ snapshot, explicit: true }))
    expect(selectionChip()).toBeNull()
    expect(currentChip()).not.toBeNull()
    expect(textarea.value).toBe(literal)
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([3, 6])
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      literal,
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
    )
  })

  it('keeps selection when the whole note is removed or automatic attachment is disabled', async () => {
    activeFile = vaultFiles[0]
    settings.attachCurrentNote = true
    await act(async () => changeDraft('Use {selection} literally'))
    await act(async () => selectionInbox.offer({ snapshot, explicit: true }))
    await act(async () => currentChip()?.querySelector('button')?.click())
    expect(currentChip()).toBeNull()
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
})
