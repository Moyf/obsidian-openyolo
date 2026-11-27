/** @jest-environment jsdom */
import type { App, PluginManifest } from 'obsidian'

import { MANAGED_BLOCK_END, MANAGED_BLOCK_START } from './core/acp/agentsMd'
import YoloPlugin from './main'

jest.mock('./ChatView', () => ({ ChatView: class {} }))
jest.mock('./core/acp/service', () => ({
  AcpSessionService: class {
    onActivityChange = jest.fn(() => () => {})
    onAvailabilityChange = jest.fn(() => () => {})
    getRunningCount = jest.fn(() => 0)
    dispose = jest.fn(async () => undefined)
  },
}))
jest.mock('./i18n', () => ({
  getUiLanguage: () => 'en',
  loadLocale: jest.fn(async () => {}),
  t: (key: string) => key,
}))
jest.mock('obsidian', () => ({
  ...jest.requireActual('../__mocks__/obsidian'),
  Platform: { isDesktopApp: true },
  addIcon: jest.fn(),
  Plugin: class {
    loadData = jest.fn<Promise<unknown>, []>(async () => ({}))
    saveData = jest.fn(async () => undefined)
    registerMarkdownPostProcessor = jest.fn()
    registerEditorExtension = jest.fn()
    registerView = jest.fn()
    addRibbonIcon = jest.fn()
    registerDomEvent = jest.fn()
    addCommand = jest.fn()
    registerEvent = jest.fn()
    addSettingTab = jest.fn()
    addStatusBarItem = jest.fn(() => ({ setText: jest.fn() }))

    constructor(
      public app: App,
      public manifest: PluginManifest,
    ) {}
  },
}))

function createPlugin(app = {} as App) {
  return new YoloPlugin(app, { version: '1.2.1' } as PluginManifest)
}

describe('AGENTS.md startup management', () => {
  const managedFixture = `Synthetic instructions\n${MANAGED_BLOCK_START}\nprevious prompt\n${MANAGED_BLOCK_END}\n`

  function fixture(data: unknown) {
    const file = { path: 'AGENTS.md' }
    let notifyProcessed!: () => void
    const processed = new Promise<void>((resolve) => {
      notifyProcessed = resolve
    })
    const process = jest.fn(
      async (_file: typeof file, transform: (body: string) => string) => {
        const result = transform(managedFixture)
        notifyProcessed()
        return result
      },
    )
    const vault = {
      getFileByPath: jest.fn(() => file),
      getAbstractFileByPath: jest.fn(),
      process,
      create: jest.fn(),
    }
    const plugin = createPlugin({
      vault,
      workspace: { on: jest.fn() },
    } as unknown as App)
    jest.spyOn(plugin, 'loadData').mockResolvedValue(data)
    return { plugin, vault, file, processed }
  }

  it.each([{ manageAgentsMd: false }, {}])(
    'does not even look up an existing file at startup when management is off: %j',
    async (data) => {
      const { plugin, vault } = fixture(data)
      await plugin.onload()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
      expect(plugin.settings.manageAgentsMd).toBe(false)
      for (const operation of Object.values(vault)) {
        expect(operation).not.toHaveBeenCalled()
      }
      plugin.onunload()
    },
  )

  it('syncs with the loaded prompt when management is enabled at startup', async () => {
    const { plugin, vault, file, processed } = fixture({
      manageAgentsMd: true,
      systemPrompt: 'enabled fixture prompt',
    })
    await plugin.onload()
    await processed
    expect(vault.getFileByPath).toHaveBeenCalledWith('AGENTS.md')
    expect(vault.process).toHaveBeenCalledWith(file, expect.any(Function))
    await expect(vault.process.mock.results[0].value).resolves.toBe(
      managedFixture.replace('previous prompt', 'enabled fixture prompt'),
    )
    plugin.onunload()
  })

  it('preserves intentional cleanup when the user disables management', async () => {
    jest.useFakeTimers()
    const { plugin, vault, processed } = fixture({ manageAgentsMd: true })
    try {
      await plugin.onload()
      await processed
      vault.process.mockClear()
      await plugin.saveSettings({ ...plugin.settings, manageAgentsMd: false })
      await jest.advanceTimersByTimeAsync(1000)
      expect(vault.process).toHaveBeenCalledTimes(1)
      await expect(vault.process.mock.results[0].value).resolves.not.toContain(
        MANAGED_BLOCK_START,
      )
    } finally {
      plugin.onunload()
      jest.useRealTimers()
    }
  })
})

describe('plugin input history persistence', () => {
  it('loads history independently of session state and saves it alongside settings', async () => {
    const plugin = createPlugin()
    const save = jest.spyOn(plugin, 'saveData')
    jest.spyOn(plugin, 'loadData').mockResolvedValue({
      showReasoning: false,
      inputHistory: ['from another session'],
    })
    await plugin.loadSettings()

    expect(plugin.inputHistory.getEntries()).toEqual(['from another session'])
    await plugin.inputHistory.append('new question')
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        showReasoning: false,
        inputHistory: ['from another session', 'new question'],
      }),
    )

    await plugin.saveSettings({ ...plugin.settings, showReasoning: true })
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        showReasoning: true,
        inputHistory: ['from another session', 'new question'],
      }),
    )
  })

  it('serializes settings and history writes with coherent snapshots', async () => {
    const plugin = createPlugin()
    await plugin.loadSettings()
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const save = jest
      .spyOn(plugin, 'saveData')
      .mockImplementationOnce(() => pending)

    const first = plugin.inputHistory.append('first')
    const settings = plugin.saveSettings({
      ...plugin.settings,
      showReasoning: false,
    })
    const second = plugin.inputHistory.append('second')
    await Promise.resolve()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0]).toMatchObject({ inputHistory: ['first'] })

    release()
    await Promise.all([first, settings, second])
    expect(save).toHaveBeenCalledTimes(3)
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        showReasoning: false,
        inputHistory: ['first', 'second'],
      }),
    )

    const reloaded = createPlugin()
    jest.spyOn(reloaded, 'loadData').mockResolvedValue(save.mock.calls[2][0])
    await reloaded.loadSettings()
    expect(reloaded.inputHistory.getEntries()).toEqual(['first', 'second'])
    expect(reloaded.settings.showReasoning).toBe(false)
  })
})
