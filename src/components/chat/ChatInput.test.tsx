/** @jest-environment jsdom */
import { act } from 'react'
import { type Root, createRoot } from 'react-dom/client'

import type { SlashSkill } from '../../core/acp/userSkills'

import ChatInput from './ChatInput'

jest.mock('../../contexts/input-history-context', () => ({
  useInputHistory: () => ({ getEntries: () => [] }),
}))
jest.mock('../../contexts/language-context', () => ({
  useLanguage: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}))
jest.mock('../../contexts/settings-context', () => ({
  useSettings: () => ({ settings: { attachCurrentNote: false } }),
}))
jest.mock('./NotePicker', () => ({ NotePicker: () => null }))
jest.mock('./selects', () => ({
  ConfigOptionSelect: () => null,
  ModeSelect: () => null,
  findConfigOption: () => null,
}))
jest.mock('./useActiveFile', () => ({ useActiveFile: () => null }))

describe('chat composer', () => {
  let host: HTMLDivElement
  let root: Root
  let textarea: HTMLTextAreaElement
  let readers: FileReader[]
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
    jest
      .spyOn(FileReader.prototype, 'readAsDataURL')
      .mockImplementation(function (this: FileReader) {
        readers.push(this)
      })
    submit.mockClear()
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
    expect(textarea.value).toBe('[skill:compact] ')
    expect(textarea.selectionStart).toBe(textarea.value.length)
    expect(host.querySelector('.yolo-acp-skill-mirror mark')?.textContent).toBe(
      '[skill:compact]',
    )
    expect(submit).not.toHaveBeenCalled()
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith('[skill:compact]', [], [], ['compact'])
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

  it('preserves a multiline draft and deletes exactly the selected skill reference', async () => {
    const original = 'first\nuse /review afterward'
    await act(async () => changeDraft(original, original.indexOf('view')))
    expect(host.querySelector('[aria-label="chat.slashCommands"]')).toBeNull()
    await act(async () => pressEnter())
    const tokenEnd = 'first\nuse [skill:Review]'.length
    expect(textarea.value).toBe('first\nuse [skill:Review] afterward')
    expect(textarea.selectionStart).toBe(tokenEnd)
    submit.mockResolvedValueOnce('failed')
    await act(async () => pressEnter())
    expect(submit).toHaveBeenCalledWith(
      'first\nuse [skill:Review] afterward',
      [],
      [],
      ['Review'],
    )
    textarea.setSelectionRange(tokenEnd, tokenEnd)
    await act(async () => pressKey('Backspace'))
    expect(textarea.value).toBe('first\nuse  afterward')
    expect(host.querySelector('mark')).toBeNull()
    expect(textarea.selectionStart).toBe('first\nuse '.length)
    await act(async () => pressEnter())
    expect(submit).toHaveBeenLastCalledWith('first\nuse  afterward', [], [])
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
    expect(textarea.value).toBe('first\nuse [skill:Review] ')
  })
})
