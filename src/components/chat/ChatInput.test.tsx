/** @jest-environment jsdom */
import { act } from 'react'
import { type Root, createRoot } from 'react-dom/client'

import ChatInput from './ChatInput'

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
    await act(async () => {
      root.render(
        <ChatInput
          running={false}
          disabled={false}
          commands={[{ name: 'compact', description: 'Compact the session' }]}
          mode={null}
          configOptions={[]}
          onModeChange={jest.fn()}
          onConfigOptionChange={jest.fn()}
          onSubmit={submit}
          onCancel={jest.fn()}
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
    expect(chips().map((chip) => chip.getAttribute('title'))).toEqual([
      'Work/Shared.md',
      'Ideas/Shared.md',
    ])
    await act(async () => chips()[0].querySelector('button')!.click())
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'Compare',
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
    )
  })

  it('does not duplicate an automatically attached current note', async () => {
    activeFile = vaultFiles[0]
    settings.attachCurrentNote = true
    await act(async () => changeDraft('Review @ideas/shared'))
    await act(async () => pressEnter())
    expect(host.querySelectorAll('.yolo-acp-note-chip')).toHaveLength(1)
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'Review',
      [],
      [{ path: 'Ideas/Shared.md', name: 'Shared' }],
    )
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
    expect(host.querySelectorAll('.yolo-acp-path-only-label')).toHaveLength(2)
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
    expect(host.querySelectorAll('.yolo-acp-path-only-label')).toHaveLength(2)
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
      'Remove path-only attachments',
    )
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledTimes(1)
    await act(async () => remove.click())
    expect(host.querySelector('.yolo-acp-note-chip')).toBeNull()
    expect(document.activeElement).toBe(textarea)
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith('/compact', [], [])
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
    expect(host.querySelector('[role="menuitem"]')?.textContent).toContain(
      '/compact',
    )
    await act(async () => pressEnter())
    expect(textarea.value).toBe('/compact ')
    expect(host.querySelector('.yolo-acp-note-chip')).toBeNull()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith('/compact', [], [])
  })
})
