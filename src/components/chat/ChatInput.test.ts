/** @jest-environment jsdom */
import type { App, TFile } from 'obsidian'

import { installChatDom } from '../../../__mocks__/chatDom'
import { createInitialSessionState } from '../../core/acp/mapper'

import { ChatInput } from './ChatInput'
import { EditorSelectionStore } from './editorSelection'
jest.mock('../../i18n', () => ({
  t: (key: string, fallback?: string) => fallback ?? key,
}))
installChatDom()

describe('native chat input', () => {
  let host: HTMLDivElement
  let root: ChatInput
  let textarea: HTMLTextAreaElement
  let readers: FileReader[]
  const revokePreview = jest.fn()
  const files: TFile[] = []
  const app = {
    vault: {
      getMarkdownFiles: () => files,
      getFiles: () => files,
      getFileByPath: (path: string) => files.find((file) => file.path === path),
    },
  } as unknown as App
  const submit = jest.fn<
    Promise<'accepted' | 'busy' | 'failed'>,
    [string, unknown[], unknown[]]
  >(async () => 'accepted')

  beforeEach(async () => {
    files.length = 0
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      value: class {
        observe = jest.fn()
        disconnect = jest.fn()
      },
    })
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
      revokeObjectURL: { configurable: true, value: revokePreview },
    })
    readers = []
    jest
      .spyOn(FileReader.prototype, 'readAsDataURL')
      .mockImplementation(function (this: FileReader) {
        readers.push(this)
      })
    submit.mockClear()
    revokePreview.mockClear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = new ChatInput(
      host,
      app,
      { getEntries: () => [] },
      {
        submit,
        cancel: jest.fn(),
        save: jest.fn(),
        mode: jest.fn(),
        config: jest.fn(),
      },
    )
    root.update(createInitialSessionState(''), null, false)
    textarea = host.querySelector('textarea')!
    textarea.value = 'Test image attachment'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })

  afterEach(() => {
    root.dispose()
    host.remove()
    jest.restoreAllMocks()
  })

  async function dispatch(action: () => void) {
    action()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  }

  const sendButton = () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!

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
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  }

  it('waits for every queued image before allowing either submission path', async () => {
    await dispatch(() => pasteImages('first.png', 'second.png'))
    expect(sendButton().disabled).toBe(true)
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'chat.imageReading',
    )
    await dispatch(() => {
      sendButton().click()
      pressEnter()
    })
    expect(submit).not.toHaveBeenCalled()

    await dispatch(() => finishImage(readers[0], 'Zmlyc3Q='))
    expect(sendButton().disabled).toBe(true)

    await dispatch(() => finishImage(readers[1], 'c2Vjb25k'))
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(sendButton().disabled).toBe(false)
    await dispatch(() => pressEnter())
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledWith(
      'Test image attachment',
      [
        expect.objectContaining({ data: 'Zmlyc3Q=' }),
        expect.objectContaining({ data: 'c2Vjb25k' }),
      ],
      [],
      undefined,
    )
  })

  it('releases the send button and shows the read error when the image fails', async () => {
    await dispatch(() => pasteImages('failed.png'))
    expect(sendButton().disabled).toBe(true)
    await dispatch(() => readers[0].dispatchEvent(new Event('error')))
    expect(sendButton().disabled).toBe(false)
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'Could not read the selected image.',
    )
    expect(submit).not.toHaveBeenCalled()
  })

  it.each(['failed', 'busy'] as const)(
    'keeps the draft and image on a %s submission',
    async (result) => {
      submit.mockResolvedValueOnce(result)
      await dispatch(() => pasteImages('draft.png'))
      await dispatch(() => finishImage(readers[0], 'Zmlyc3Q='))
      await dispatch(pressEnter)
      expect(textarea.value).toBe('Test image attachment')
      expect(host.querySelector('.yolo-acp-input-image')).not.toBeNull()
      expect(revokePreview).not.toHaveBeenCalled()
      await dispatch(pressEnter)
      expect(textarea.value).toBe('')
      expect(host.querySelector('.yolo-acp-input-image')).toBeNull()
      expect(revokePreview).toHaveBeenCalledTimes(1)
    },
  )

  it('keeps renamed notes selected and removes a deleted attachment before sending', async () => {
    const file = { path: 'one.md', basename: 'one', extension: 'md' } as TFile
    files.push(file)
    const attach = host.querySelector<HTMLButtonElement>(
      '.yolo-chat-user-input-upload-button',
    )!
    attach.click()
    document
      .querySelector<HTMLButtonElement>('[role=menuitemcheckbox]')!
      .click()
    Object.assign(file, { path: 'two.md', basename: 'two' })
    root.refreshNotes()
    const row = document.querySelector('[role=menuitemcheckbox]')!
    expect(row.getAttribute('aria-checked')).toBe('true')
    expect(row.textContent).toContain('two')
    expect(
      host.querySelector('.yolo-acp-note-chip')?.getAttribute('title'),
    ).toBe('two.md')
    files.length = 0
    root.refreshNotes()
    expect(host.querySelector('.yolo-acp-note-chip')).toBeNull()
    await dispatch(pressEnter)
    expect(submit).toHaveBeenCalledWith(
      'Test image attachment',
      [],
      [],
      undefined,
    )
  })

  it('captures the live selection at send and allows excluding it', async () => {
    root.dispose()
    const source = new EditorSelectionStore()
    root = new ChatInput(
      host,
      app,
      { getEntries: () => [] },
      {
        submit,
        cancel: jest.fn(),
        save: jest.fn(),
        mode: jest.fn(),
        config: jest.fn(),
      },
      source,
    )
    root.update(createInitialSessionState(''), null, false)
    textarea = host.querySelector('textarea')!
    const snapshot = { path: 'note.md', text: 'selected text' }
    source.update(snapshot)
    textarea.value = 'question'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    await dispatch(pressEnter)
    expect(submit).toHaveBeenCalledWith('question', [], [], snapshot)
    textarea.value = 'another'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    host.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!.click()
    await dispatch(pressEnter)
    expect(submit).toHaveBeenLastCalledWith('another', [], [], undefined)
  })

  it('adds a path-only vault mention at the caret without attaching its contents', async () => {
    const file = {
      path: 'assets/image.png',
      name: 'image.png',
      basename: 'image',
      extension: 'png',
    } as TFile
    files.push(file)
    textarea.value = 'explain @image now'
    textarea.setSelectionRange(14, 14)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    expect(host.querySelector('[role="listbox"]')?.textContent).toContain(
      'image.png',
    )
    await dispatch(pressEnter)
    expect(textarea.value).toBe('explain  now')
    expect(host.querySelector('.yolo-acp-path-only-label')).not.toBeNull()
    await dispatch(pressEnter)
    expect(submit).toHaveBeenCalledWith(
      'explain  now',
      [],
      [{ kind: 'vault-path', path: 'assets/image.png' }],
      undefined,
    )
  })

  it('inserts a skill at the caret without converting it into an ACP command', async () => {
    root.dispose()
    root = new ChatInput(
      host,
      app,
      { getEntries: () => [] },
      {
        submit,
        cancel: jest.fn(),
        save: jest.fn(),
        mode: jest.fn(),
        config: jest.fn(),
        skills: async () => [{ id: 'test-skill', name: 'Test skill' }],
      },
    )
    root.update(createInitialSessionState(''), null, false)
    textarea = host.querySelector('textarea')!
    textarea.value = 'please /test'
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    await dispatch(() =>
      textarea.dispatchEvent(new Event('input', { bubbles: true })),
    )
    expect(
      host.querySelector('.yolo-acp-command-popup')?.textContent,
    ).toContain('/test-skill')
    await dispatch(pressEnter)
    expect(textarea.value).toContain('/test-skill')
    expect(host.querySelector('.yolo-acp-skill-mark')?.textContent).toBe(
      '/test-skill',
    )
    const selected = textarea.value
    textarea.value = 'please /test'
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    textarea.dispatchEvent(
      new InputEvent('input', { inputType: 'historyUndo', bubbles: true }),
    )
    expect(host.querySelector('.yolo-acp-skill-mark')).toBeNull()
    expect(
      host.querySelector<HTMLElement>('.yolo-acp-command-popup')?.hidden,
    ).toBe(true)
    textarea.value = selected
    textarea.setSelectionRange(0, selected.length)
    textarea.dispatchEvent(
      new InputEvent('input', { inputType: 'historyRedo', bubbles: true }),
    )
    expect(host.querySelector('.yolo-acp-skill-mark')?.textContent).toBe(
      '/test-skill',
    )
    const setData = jest.fn()
    const copy = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(copy, 'clipboardData', { value: { setData } })
    textarea.dispatchEvent(copy)
    expect(setData).toHaveBeenCalledWith('text/plain', 'please /test-skill ')
    const cut = new Event('cut', { bubbles: true, cancelable: true })
    Object.defineProperty(cut, 'clipboardData', { value: { setData } })
    textarea.dispatchEvent(cut)
    expect(textarea.value).toBe('')
    expect(host.querySelector('.yolo-acp-skill-mark')).toBeNull()
    textarea.value = selected
    textarea.dispatchEvent(
      new InputEvent('input', { inputType: 'historyUndo', bubbles: true }),
    )
    expect(host.querySelector('.yolo-acp-skill-mark')?.textContent).toBe(
      '/test-skill',
    )
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    await dispatch(pressEnter)
    expect(submit).toHaveBeenCalledWith(
      'please /test-skill',
      [],
      [],
      undefined,
      ['test-skill'],
      false,
    )
  })

  it('adds text mentions as resource attachments and does not choose during IME', async () => {
    const file = {
      path: 'notes/context.md',
      name: 'context.md',
      basename: 'context',
      extension: 'md',
    } as TFile
    files.push(file)
    textarea.value = 'ask @context'
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        isComposing: true,
        bubbles: true,
      }),
    )
    expect(textarea.value).toBe('ask @context')
    await dispatch(pressEnter)
    await dispatch(pressEnter)
    expect(submit).toHaveBeenCalledWith(
      'ask',
      [],
      [{ path: 'notes/context.md', name: 'context' }],
      undefined,
    )
  })

  it('toggles the active note independently without removing its chip', async () => {
    const file = {
      path: 'active.md',
      name: 'active.md',
      basename: 'active',
      extension: 'md',
    } as TFile
    files.push(file)
    root.update(createInitialSessionState(''), file, true)
    const chip = host.querySelector<HTMLElement>(
      '.yolo-acp-note-chip.is-current',
    )!
    expect(chip.getAttribute('aria-checked')).toBe('true')
    chip.click()
    expect(
      host
        .querySelector('.yolo-acp-note-chip.is-current')
        ?.getAttribute('aria-checked'),
    ).toBe('false')
    await dispatch(pressEnter)
    expect(submit).toHaveBeenCalledWith(
      'Test image attachment',
      [],
      [],
      undefined,
    )
  })

  it('retains search, focus and current choices when ACP refreshes model options', () => {
    const state = createInitialSessionState('')
    const model = {
      type: 'select' as const,
      category: 'model' as const,
      id: 'model',
      name: 'Model',
      currentValue: 'a',
      options: [
        { value: 'a', name: 'Alpha' },
        { value: 'b', name: 'Beta' },
      ],
    }
    root.update({ ...state, configOptions: [model] }, null, false)
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Alpha"]',
    )!
    trigger.click()
    const field = document.querySelector<HTMLInputElement>(
      '.yolo-acp-select-search input',
    )!
    field.value = 'bet'
    field.dispatchEvent(new Event('input'))
    root.update(
      { ...state, configOptions: [{ ...model, currentValue: 'b' }] },
      null,
      false,
    )
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('bet')
    expect(document.querySelectorAll('[role=menuitemradio]')).toHaveLength(1)
    expect(
      document
        .querySelector('[role=menuitemradio]')
        ?.getAttribute('aria-checked'),
    ).toBe('true')
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    expect(document.activeElement).toBe(trigger)
    expect(trigger.getAttribute('aria-label')).toBe('Beta')
  })
})
