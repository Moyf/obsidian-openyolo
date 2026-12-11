import type { SessionConfigOption } from '@agentclientprotocol/sdk/unstable'
import type { App, TFile } from 'obsidian'

import type { SlashSkill } from '../../core/acp/userSkills'
import type { InputHistory } from '../../core/inputHistory'
import { t } from '../../i18n'
import type { ChatSessionState } from '../../types/chat'

import {
  type AttachedNote,
  type ComposerAttachment,
  type SubmitResult,
  buildComposerAttachments,
  hasComposerText,
  hasSlashCommandPrefix,
  isAutoAttachedCurrentNote,
} from './composer'
import { button, icon } from './controls'
import {
  type EditorSelectionSnapshot,
  type EditorSelectionSource,
  selectionPreview,
} from './editorSelection'
import { admitImageAttachments } from './imageAttachments'
import {
  FILE_INPUT_ACCEPT,
  type InputImage,
  isTextLikeFile,
  readImageFile,
  resolveFilePath,
} from './inputFiles'
import {
  InputHistoryNavigation,
  historyDirectionForKey,
} from './inputHistoryNavigation'
import { filterAndSortNoteFiles } from './notePickerSearch'
import {
  ChatSelect,
  Picker,
  menuItem,
  menuTrigger,
  searchField,
} from './selects'
import {
  replaceDraftRange,
  skillReferences,
  skillTag,
  skillToken,
  slashAtCaret,
  visibleDraftText,
} from './skillReferences'
import {
  findVaultFileMention,
  isImeKey,
  isTextAttachmentName,
} from './vaultFileMention'

type Actions = {
  submit: (
    text: string,
    images: InputImage[],
    notes: ComposerAttachment[],
    selection?: EditorSelectionSnapshot,
    skillIds?: string[],
    leadingSkill?: boolean,
  ) => Promise<SubmitResult>
  skills?: () => Promise<SlashSkill[]>
  cancel: () => void
  save: () => Promise<void>
  mode: (value: string) => void
  config: (id: string, value: string) => void
}

export class ChatInput {
  private readonly root: HTMLElement
  private readonly chips: HTMLElement
  private readonly editor: HTMLTextAreaElement
  private readonly mirror: HTMLElement
  private readonly resizeObserver?: ResizeObserver
  private readonly files: HTMLInputElement
  private readonly attach: HTMLButtonElement
  private readonly send: HTMLButtonElement
  private readonly modeSelect: ChatSelect
  private readonly effortSelect: ChatSelect
  private readonly modelSelect: ChatSelect
  private readonly commands: HTMLElement
  private readonly messages: HTMLElement
  private readonly historyNav = new InputHistoryNavigation()
  private readonly picker = new Picker()
  private readonly pending = new Map<AbortController, number>()
  private readonly notes = new Set<TFile>()
  private readonly external = new Map<string, AttachedNote>()
  private readonly pathOnly = new Map<string, TFile>()
  private readonly excludedFiles = new Set<string>()
  private images: InputImage[] = []
  private activeFile: TFile | null = null
  private excluded: TFile | null = null
  private attachCurrent = true
  private state?: ChatSessionState
  private submitting = false
  private disposed = false
  private commandIndex = 0
  private error = ''
  private mentionDismissed = false
  private composing = false
  private skills: SlashSkill[] = []
  private skillRequest = false
  private skillGeneration = 0
  private picked = new Map<string, string>()
  private nextSkillTag = 0
  private slashDismissed = false
  private includeSelection = true
  private stopSelection?: () => void
  constructor(
    parent: HTMLElement,
    private app: App,
    private history: Pick<InputHistory, 'getEntries'>,
    private actions: Actions,
    private selection?: EditorSelectionSource,
  ) {
    this.root = parent.createDiv('yolo-chat-input-wrapper')
    this.commands = this.root.createDiv(
      'yolo-popover-surface yolo-popover-surface--default yolo-acp-command-popup',
    )
    this.commands.hidden = true
    const box = this.root
      .createDiv('yolo-chat-user-input-container')
      .createDiv('yolo-chat-user-input-wrapper')
    this.chips = box.createDiv('yolo-chat-user-input-files')
    this.stopSelection = selection?.subscribe(() => {
      this.includeSelection = true
      this.renderChips()
    })
    this.chips.hidden = true
    this.messages = box.createDiv()
    this.messages.hidden = true
    const editorBox = box.createDiv('yolo-chat-user-input-editor')
    this.mirror = editorBox.createDiv({
      cls: 'yolo-acp-skill-mirror',
      attr: { 'aria-hidden': 'true' },
    })
    this.mirror.hidden = true
    this.editor = editorBox.createEl('textarea', {
      cls: 'yolo-acp-textarea',
      attr: {
        rows: '1',
        placeholder: t('chat.inputPlaceholder'),
        'aria-label': t('chat.inputPlaceholder'),
      },
    })
    const Observer = this.editor.ownerDocument.defaultView?.ResizeObserver
    if (Observer) {
      this.resizeObserver = new Observer(() => this.syncMirror())
      this.resizeObserver.observe(this.editor)
    }
    this.editor.onscroll = () => this.syncMirror()
    this.editor.onblur = () => {
      this.mentionDismissed = true
      this.slashDismissed = true
      this.renderCommands()
    }
    this.editor.oninput = (event) => {
      this.historyNav.reset()
      const inputType = event.inputType
      const historyEdit =
        inputType === 'historyUndo' || inputType === 'historyRedo'
      this.mentionDismissed = historyEdit
      this.slashDismissed = historyEdit
      this.edited()
    }
    this.editor.onselect = () => this.renderCommands()
    this.editor.addEventListener('compositionstart', () => {
      this.composing = true
      this.renderCommands()
    })
    this.editor.addEventListener('compositionend', () => {
      this.composing = false
      this.edited()
    })
    this.editor.onkeydown = (event) => this.keydown(event)
    const copy = (event: ClipboardEvent, cut: boolean) => {
      const start = this.editor.selectionStart
      const end = this.editor.selectionEnd
      if (start === end || !event.clipboardData) return
      const raw = this.editor.value.slice(start, end)
      const clean = visibleDraftText(raw)
      if (raw === clean) return
      event.preventDefault()
      event.clipboardData.setData('text/plain', clean)
      if (cut) {
        replaceDraftRange(this.editor, start, end, '')
        this.edited()
      }
    }
    this.editor.addEventListener('copy', (event) => copy(event, false))
    this.editor.addEventListener('cut', (event) => copy(event, true))
    this.editor.onpaste = (event) => {
      const files = Array.from(event.clipboardData?.items ?? [])
        .filter((x) => x.type.startsWith('image/'))
        .map((x) => x.getAsFile())
        .filter((x): x is File => x !== null)
      if (files.length) {
        event.preventDefault()
        this.readImages(files)
      }
    }
    const row = box.createDiv('yolo-chat-user-input-send-row')
    this.attach = button(
      row.createDiv('yolo-acp-select'),
      'yolo-chat-user-input-submit-button yolo-chat-user-input-upload-button',
      t('chat.attach'),
      () => this.pickNotes(),
      'plus',
    )
    menuTrigger(this.attach)
    this.files = row.createEl('input', {
      attr: { type: 'file', accept: FILE_INPUT_ACCEPT, multiple: '' },
    })
    this.files.hidden = true
    this.files.onchange = () => {
      const files = Array.from(this.files.files ?? [])
      for (const file of files.filter(
        (f) => !f.type.startsWith('image/') && isTextLikeFile(f),
      )) {
        const path = resolveFilePath(file)
        if (path) this.external.set(path, { path, name: file.name })
      }
      this.files.value = ''
      this.readImages(files.filter((f) => f.type.startsWith('image/')))
      this.renderChips()
    }
    this.send = button(
      row.createDiv('yolo-chat-user-input-send-row__right'),
      'yolo-chat-user-input-submit-button-circle',
      t('common.send', 'Send'),
      () => (this.running ? this.actions.cancel() : void this.submit()),
      'arrow-up',
    )
    const toolbar = this.root.createDiv('yolo-chat-user-input-toolbar')
    const left = toolbar.createDiv('yolo-chat-user-input-toolbar__left')
    this.modeSelect = new ChatSelect(left, 'mode')
    const save = button(
      left,
      'yolo-chat-toolbar-icon-button',
      t('chat.saveToNote'),
      () => {
        if (save.disabled) return
        save.disabled = true
        void this.actions.save().finally(() => {
          save.disabled = false
        })
      },
      'save',
    )
    const right = toolbar.createDiv('yolo-chat-user-input-toolbar__right')
    this.effortSelect = new ChatSelect(right, 'effort')
    this.modelSelect = new ChatSelect(right, 'model', t('chat.searchModels'))
    this.refreshButtons()
  }
  private get running() {
    return ['preparing', 'running', 'cancelling'].includes(
      this.state?.status ?? '',
    )
  }
  private get disabled() {
    return this.submitting || this.state?.status === 'loading'
  }
  private get current() {
    return this.attachCurrent &&
      this.activeFile?.extension === 'md' &&
      this.excluded !== this.activeFile
      ? this.activeFile
      : null
  }
  update(
    next: ChatSessionState,
    activeFile: TFile | null,
    attachCurrent: boolean,
  ) {
    const previous = this.state
    if (previous?.sessionId !== next.sessionId) {
      this.skillGeneration++
      this.skillRequest = false
      this.skills = []
    }
    const stopped = this.running
    const disabled = this.disabled
    const contextChanged =
      this.activeFile !== activeFile || this.attachCurrent !== attachCurrent
    if (this.activeFile !== activeFile) this.excluded = null
    this.activeFile = activeFile
    this.attachCurrent = attachCurrent
    this.state = next
    if (contextChanged || this.disabled !== disabled) {
      this.renderChips()
      this.picker.refresh()
    }
    if (
      previous?.mode !== next.mode ||
      previous.configOptions !== next.configOptions
    )
      this.renderToolbar()
    if (previous?.commands !== next.commands) this.renderCommands()
    if (!previous || this.running !== stopped || this.disabled !== disabled)
      this.refreshButtons()
  }
  private refreshButtons() {
    this.attach.disabled =
      this.editor.disabled =
      this.files.disabled =
        this.disabled
    this.send.disabled =
      !this.running &&
      (this.disabled ||
        this.pending.size > 0 ||
        this.pathSlashConflict ||
        !hasComposerText(this.editor.value))
    if (this.send.classList.contains('is-stop') !== this.running) {
      this.send.classList.toggle('is-stop', this.running)
      const label = t(this.running ? 'chat.stopGenerating' : 'common.send')
      this.send.title = label
      this.send.setAttribute('aria-label', label)
      this.send.replaceChildren()
      icon(
        this.send,
        this.running ? 'square' : 'arrow-up',
        this.running ? 12 : 14,
      )
    }
  }
  private get pathSlashConflict() {
    const text = this.editor.value
    const refs = skillReferences(text, this.picked)
    const leadingSkill =
      refs.length > 0 && !visibleDraftText(text.slice(0, refs[0].start)).trim()
    return (
      !leadingSkill &&
      hasSlashCommandPrefix(visibleDraftText(text)) &&
      this.attachments().some((item) => item.kind === 'vault-path')
    )
  }
  private attachmentKey(note: ComposerAttachment): string {
    return `${note.kind === 'vault-path' ? 'path' : note.absolute ? 'external' : 'vault'}:${note.path}`
  }
  private attachments(includeExcluded = false): ComposerAttachment[] {
    const current =
      includeExcluded &&
      this.attachCurrent &&
      this.activeFile?.extension === 'md'
        ? this.activeFile
        : this.current
    const notes = buildComposerAttachments(
      current ? { path: current.path, name: current.basename } : null,
      Array.from(this.notes.values(), (n) => ({
        path: n.path,
        name: n.basename,
      })),
      Array.from(this.external.values()),
    )
    const all: ComposerAttachment[] = [
      ...notes,
      ...Array.from(this.pathOnly.keys(), (path) => ({
        kind: 'vault-path' as const,
        path,
      })),
    ]
    return includeExcluded
      ? all
      : all.filter((note) => !this.excludedFiles.has(this.attachmentKey(note)))
  }
  private renderChips() {
    this.chips.replaceChildren()
    const selection = this.selection?.getSnapshot()
    const hasCurrent = this.attachCurrent && this.activeFile?.extension === 'md'
    const autoContext =
      selection || hasCurrent
        ? this.chips.createDiv('yolo-acp-auto-context')
        : null
    if (selection) {
      const chip = autoContext!.createEl('button', {
        cls: 'yolo-acp-note-chip',
        attr: {
          type: 'button',
          title: selection.path,
          'aria-pressed': String(this.includeSelection),
          'data-included': String(this.includeSelection),
        },
      })
      icon(chip, 'text-select', 12, 'yolo-acp-note-chip__icon')
      chip.createSpan({
        cls: 'yolo-acp-note-chip__name',
        text: selectionPreview(selection.text),
      })
      chip.disabled = this.disabled
      chip.onclick = () => {
        this.includeSelection = !this.includeSelection
        this.renderChips()
        this.editor.focus()
      }
    }
    for (const note of this.attachments(true)) {
      const key = this.attachmentKey(note)
      const current =
        note.kind !== 'vault-path' &&
        !note.absolute &&
        note.path === this.activeFile?.path &&
        this.attachCurrent
      const included = current
        ? this.excluded !== this.activeFile
        : !this.excludedFiles.has(key)
      if (note.kind === 'vault-path') {
        const chip = this.chips.createSpan({
          cls: 'yolo-acp-note-chip',
          attr: {
            title: note.path,
            'data-included': String(included),
            role: 'switch',
            tabindex: '0',
            'aria-checked': String(included),
          },
        })
        button(
          chip,
          'yolo-acp-note-chip__remove',
          t('chat.removeAttachment'),
          () => {
            this.pathOnly.delete(note.path)
            this.excludedFiles.delete(key)
            this.renderChips()
            this.editor.focus()
          },
          'x',
          12,
        ).disabled = this.disabled
        icon(chip, 'file', 12, 'yolo-acp-note-chip__icon')
        chip.createSpan({ cls: 'yolo-acp-note-chip__name', text: note.path })
        chip.createSpan({
          cls: 'yolo-acp-path-only-label',
          text: t('chat.vaultFilePathOnly'),
        })
        chip.onclick = (event) => {
          if (
            (event.target as HTMLElement).closest('.yolo-acp-note-chip__remove')
          )
            return
          if (this.disabled) return
          if (included) this.excludedFiles.add(key)
          else this.excludedFiles.delete(key)
          this.renderChips()
          this.editor.focus()
        }
        chip.onkeydown = (event) => {
          if (event.target !== chip) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            chip.click()
          }
        }
        continue
      }
      const chip = (current ? autoContext! : this.chips).createSpan({
        cls: 'yolo-acp-note-chip' + (current ? ' is-current' : ''),
        attr: {
          title: note.path,
          'data-included': String(included),
          role: 'switch',
          tabindex: '0',
          'aria-checked': String(included),
        },
      })
      if (current && selection) autoContext!.prepend(chip)
      const remove = button(
        chip,
        'yolo-acp-note-chip__remove',
        t('chat.removeAttachment') + ': ' + note.name,
        () => {
          if (current) this.excluded = this.activeFile
          if (note.absolute) this.external.delete(note.path)
          else {
            for (const file of this.notes)
              if (file.path === note.path) this.notes.delete(file)
          }
          this.excludedFiles.delete(key)
          this.renderChips()
          this.editor.focus()
        },
        'x',
        12,
      )
      remove.disabled = this.disabled
      icon(
        chip,
        note.absolute ? 'paperclip' : 'file-text',
        12,
        'yolo-acp-note-chip__icon',
      )
      chip.createSpan({ cls: 'yolo-acp-note-chip__name', text: note.name })
      chip.onclick = (event) => {
        if (
          (event.target as HTMLElement).closest('.yolo-acp-note-chip__remove')
        )
          return
        if (this.disabled) return
        if (current) this.excluded = included ? this.activeFile : null
        else if (included) this.excludedFiles.add(key)
        else this.excludedFiles.delete(key)
        this.renderChips()
        this.editor.focus()
      }
      chip.onkeydown = (event) => {
        if (event.target !== chip) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          chip.click()
        }
      }
    }
    this.images.forEach((image, index) => {
      const chip = this.chips.createDiv('yolo-acp-input-image')
      chip.createEl('img', {
        attr: {
          src: image.previewUrl,
          alt: t('chat.attachedImage') + ' ' + (index + 1),
        },
      })
      button(
        chip,
        'yolo-acp-input-image-remove',
        t('chat.removeImage') + ' ' + (index + 1),
        () => {
          URL.revokeObjectURL(image.previewUrl)
          this.images = this.images.filter((x) => x !== image)
          this.renderChips()
        },
        'x',
        10,
      ).disabled = this.disabled
    })
    this.chips.hidden = !this.chips.childElementCount
    this.imageStatus()
  }
  private readImages(files: File[]) {
    if (!files.length) return
    const bytes =
      this.images.reduce((n, i) => n + i.size, 0) +
      Array.from(this.pending.values()).reduce((a, b) => a + b, 0)
    const { accepted, rejected } = admitImageAttachments(
      files,
      this.images.length + this.pending.size,
      bytes,
    )
    const labels = {
      file_too_large: 'chat.imageTooLarge',
      count_limit: 'chat.imageCountLimit',
      total_size_limit: 'chat.imageTotalLimit',
    }
    this.error = [...new Set(rejected.map((r) => t(labels[r.reason])))].join(
      ' ',
    )
    for (const file of accepted) {
      const controller = new AbortController()
      this.pending.set(controller, file.size)
      void readImageFile(file, controller.signal)
        .then((image) => {
          if (this.disposed) URL.revokeObjectURL(image.previewUrl)
          else {
            this.images.push(image)
            this.renderChips()
          }
        })
        .catch(() => {
          if (!this.disposed)
            this.error = t(
              'chat.imageReadFailed',
              'Could not read the selected image.',
            )
        })
        .finally(() => {
          this.pending.delete(controller)
          if (!this.disposed) this.imageStatus()
        })
    }
    this.imageStatus()
  }
  private imageStatus() {
    this.messages.hidden =
      !this.error && !this.pending.size && !this.pathSlashConflict
    this.messages.replaceChildren()
    if (this.error)
      this.messages.createDiv({
        cls: 'yolo-acp-attachment-error',
        attr: { role: 'alert' },
        text: this.error,
      })
    if (this.pending.size)
      this.messages.createDiv({
        cls: 'yolo-acp-attachment-status',
        attr: { role: 'status' },
        text: t('chat.imageReading'),
      })
    if (this.pathSlashConflict)
      this.messages.createDiv({
        cls: 'yolo-acp-attachment-status',
        attr: { role: 'status' },
        text: t('chat.vaultPathSlashConflict'),
      })
    this.refreshButtons()
  }
  private pickNotes() {
    this.picker.open(this.attach, 'left', (surface, close) => {
      button(
        surface.createDiv('yolo-acp-attach-actions'),
        'yolo-popover-item',
        t('chat.attachFile'),
        () => {
          close()
          this.files.click()
        },
      )
      const field = searchField(surface, t('chat.searchNotes'), () => render())
      let files = this.app.vault.getMarkdownFiles()
      const list = surface.createDiv({
        cls: 'yolo-model-select-list',
        attr: { role: 'menu' },
      })
      const limited = surface.createDiv({
        cls: 'yolo-acp-note-results-limited',
        text: t('chat.noteResultsLimited'),
        attr: { role: 'status' },
      })
      const render = () => {
        list.replaceChildren()
        const results = filterAndSortNoteFiles(files, field.value)
        limited.hidden = results.total === results.files.length
        for (const file of results.files) {
          const selected = () =>
            file.path === this.current?.path || this.notes.has(file)
          const item = menuItem(
            list,
            file.basename,
            selected(),
            () => {
              if (
                isAutoAttachedCurrentNote(
                  this.attachCurrent,
                  this.activeFile?.path ?? null,
                  file.path,
                )
              ) {
                this.excluded = this.excluded === file ? null : file
                this.notes.delete(file)
              } else if (this.notes.has(file)) this.notes.delete(file)
              else this.notes.add(file)
              this.renderChips()
              item.setAttribute('aria-checked', String(selected()))
              item.dataset.state = selected() ? 'checked' : 'unchecked'
              item.lastElementChild!.textContent = selected() ? '✓' : ''
            },
            true,
            file.parent?.path === '/' ? undefined : file.parent?.path,
          )
        }
      }
      render()
      return () => {
        files = this.app.vault.getMarkdownFiles()
        render()
      }
    })
  }
  refreshNotes() {
    if (
      this.activeFile &&
      this.app.vault.getFileByPath(this.activeFile.path) !== this.activeFile
    )
      this.activeFile = null
    for (const file of this.notes)
      if (this.app.vault.getFileByPath(file.path) !== file)
        this.notes.delete(file)
    for (const [path, file] of this.pathOnly)
      if (this.app.vault.getFileByPath(file.path) !== file)
        this.pathOnly.delete(path)
    this.renderChips()
    this.picker.refresh()
  }
  private get matches() {
    const slash = this.slash
    if (!slash) return []
    const commands =
      slash.start === 0
        ? (this.state?.commands ?? [])
            .filter((c) => c.name.toLowerCase().includes(slash.query))
            .slice(0, 8)
            .map((item) => ({ kind: 'command' as const, item }))
        : []
    const skills = this.skills
      .filter((item) =>
        [item.id, item.name, item.description].some((value) =>
          value?.toLowerCase().includes(slash.query),
        ),
      )
      .slice(0, 8)
      .map((item) => ({ kind: 'skill' as const, item }))
    return [...commands, ...skills]
  }
  private get slash() {
    if (this.composing || this.slashDismissed) return null
    return slashAtCaret(
      this.editor.value,
      this.editor.selectionStart,
      this.editor.selectionEnd,
    )
  }
  private get mention() {
    if (this.composing || this.mentionDismissed) return null
    return findVaultFileMention(
      this.editor.value,
      this.editor.selectionStart,
      this.editor.selectionEnd,
    )
  }
  private get mentionFiles() {
    const mention = this.mention
    if (!mention) return []
    return filterAndSortNoteFiles(this.app.vault.getFiles(), mention.query, 8)
      .files
  }
  private chooseMention(candidate: TFile) {
    const mention = this.mention
    const file = this.app.vault.getFileByPath(candidate.path)
    if (!mention || !file) return
    if (isTextAttachmentName(file.name)) this.notes.add(file)
    else this.pathOnly.set(file.path, file)
    this.editor.setRangeText('', mention.start, mention.end, 'end')
    this.mentionDismissed = true
    this.historyNav.reset()
    this.renderChips()
    this.edited()
    this.editor.focus()
  }
  private choose(candidate: (typeof this.matches)[number]) {
    const slash = this.slash
    if (!slash) return
    let token = '/' + candidate.item.name
    if (candidate.kind === 'skill') {
      const id = candidate.item.id
      const tag = this.picked.get(id) ?? skillTag(this.nextSkillTag++)
      this.picked.set(id, tag)
      token = skillToken(id, tag)
    }
    replaceDraftRange(
      this.editor,
      slash.start,
      slash.end,
      token + (slash.end === this.editor.value.length ? ' ' : ''),
    )
    this.slashDismissed = true
    this.historyNav.reset()
    this.edited()
    this.editor.focus()
  }
  private renderCommands() {
    this.commands.replaceChildren()
    const mention = this.mention
    if (mention) {
      const files = this.mentionFiles
      this.commandIndex = Math.min(
        this.commandIndex,
        Math.max(0, files.length - 1),
      )
      const list = this.commands.createDiv({
        cls: 'yolo-model-select-list',
        attr: { role: 'listbox', 'aria-label': t('chat.vaultFiles') },
      })
      files.forEach((file, index) => {
        const item = list.createEl('button', {
          cls:
            'yolo-popover-item yolo-acp-command-item' +
            (index === this.commandIndex ? ' is-active' : ''),
          attr: {
            type: 'button',
            role: 'option',
            'aria-selected': String(index === this.commandIndex),
            title: file.path,
          },
          text: file.path,
        })
        if (!isTextAttachmentName(file.name))
          item.createSpan({
            cls: 'yolo-acp-path-only-label',
            text: t('chat.vaultFilePathOnly'),
          })
        item.onmousedown = (event) => event.preventDefault()
        item.onclick = () => this.chooseMention(file)
      })
      this.commands.hidden = false
      this.editor.setAttribute('aria-haspopup', 'listbox')
      this.editor.setAttribute('aria-expanded', 'true')
      return
    }
    if (!this.slash) {
      this.skillGeneration++
      this.skillRequest = false
      this.skills = []
    } else if (this.actions.skills && !this.skillRequest) {
      this.skillRequest = true
      const generation = ++this.skillGeneration
      void this.actions.skills().then(
        (skills) => {
          if (!this.disposed && this.skillGeneration === generation) {
            this.skills = skills
            this.renderCommands()
          }
        },
        () => {
          if (!this.disposed && this.skillGeneration === generation)
            this.skills = []
        },
      )
    }
    const matches = this.matches
    this.commands.hidden = !matches.length
    this.editor.setAttribute('aria-expanded', String(Boolean(matches.length)))
    if (!matches.length) {
      this.editor.removeAttribute('aria-haspopup')
      return
    }
    this.editor.setAttribute('aria-haspopup', 'menu')
    this.commandIndex = Math.min(this.commandIndex, matches.length - 1)
    const list = this.commands.createDiv({
      cls: 'yolo-model-select-list',
      attr: { role: 'menu' },
    })
    matches.forEach((candidate, index) => {
      const cmd = candidate.item
      const item = list.createEl('button', {
        cls:
          'yolo-popover-item yolo-acp-command-item' +
          (index === this.commandIndex ? ' is-active' : ''),
        attr: { type: 'button', role: 'menuitem' },
      })
      const content = item.createSpan('yolo-acp-command-item__content')
      content.createSpan({
        cls: 'yolo-acp-command-item__label',
        text: '/' + (candidate.kind === 'skill' ? candidate.item.id : cmd.name),
      })
      if (cmd.description)
        content.createSpan({
          cls: 'yolo-acp-command-desc',
          text: cmd.description,
        })
      item.onmousedown = (e) => e.preventDefault()
      if (candidate.kind === 'skill')
        content.createSpan({ cls: 'yolo-acp-path-only-label', text: 'Skill' })
      item.onclick = () => this.choose(candidate)
    })
  }
  private edited() {
    this.commandIndex = 0
    this.editor.setCssProps({ '--yolo-composer-height': 'auto' })
    this.editor.setCssProps({
      '--yolo-composer-height': Math.min(this.editor.scrollHeight, 160) + 'px',
    })
    this.renderMirror()
    this.renderCommands()
    this.imageStatus()
  }
  private syncMirror() {
    this.mirror.setCssProps({
      '--yolo-skill-mirror-width': `${this.editor.clientWidth}px`,
      '--yolo-skill-mirror-height': `${this.editor.clientHeight}px`,
    })
    this.mirror.scrollTop = this.editor.scrollTop
    this.mirror.scrollLeft = this.editor.scrollLeft
  }
  private renderMirror() {
    const text = this.editor.value
    const refs = skillReferences(text, this.picked)
    this.mirror.replaceChildren()
    this.mirror.hidden = refs.length === 0
    if (!refs.length) return
    let previous = 0
    const doc = this.editor.ownerDocument
    for (const ref of refs) {
      this.mirror.appendChild(
        doc.createTextNode(text.slice(previous, ref.start + 1)),
      )
      this.mirror.createSpan({
        cls: 'yolo-acp-skill-mark',
        text: `/${ref.id}`,
      })
      this.mirror.appendChild(
        doc.createTextNode(text.slice(ref.start + ref.id.length + 2, ref.end)),
      )
      previous = ref.end
    }
    this.mirror.appendChild(
      doc.createTextNode(
        text.slice(previous) + (text.endsWith('\n') ? '\u200b' : ''),
      ),
    )
    this.syncMirror()
  }
  private keydown(e: KeyboardEvent) {
    if (this.composing || isImeKey(e)) return
    if (this.mention) {
      const files = this.mentionFiles
      if (e.key === 'Escape') {
        e.preventDefault()
        this.mentionDismissed = true
        this.renderCommands()
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        this.commandIndex = Math.max(
          0,
          Math.min(
            files.length - 1,
            this.commandIndex + (e.key === 'ArrowDown' ? 1 : -1),
          ),
        )
        this.renderCommands()
        return
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        if (files[this.commandIndex])
          this.chooseMention(files[this.commandIndex])
        return
      }
    }
    const matches = this.matches
    if (matches.length) {
      if (e.key === 'Escape') {
        e.preventDefault()
        this.slashDismissed = true
        this.renderCommands()
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        this.commandIndex = Math.max(
          0,
          Math.min(
            matches.length - 1,
            this.commandIndex + (e.key === 'ArrowDown' ? 1 : -1),
          ),
        )
        this.renderCommands()
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        this.choose(matches[this.commandIndex])
        return
      }
    }
    if (
      (e.key === 'Backspace' || e.key === 'Delete') &&
      this.editor.selectionStart === this.editor.selectionEnd &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      const caret = this.editor.selectionStart
      const reference = skillReferences(this.editor.value, this.picked).find(
        ({ start, end }) =>
          e.key === 'Backspace'
            ? caret > start && caret <= end
            : caret >= start && caret < end,
      )
      if (reference) {
        e.preventDefault()
        replaceDraftRange(this.editor, reference.start, reference.end, '')
        this.edited()
        return
      }
    }
    const direction = historyDirectionForKey({
      key: e.key,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      selectionStart: this.editor.selectionStart,
      selectionEnd: this.editor.selectionEnd,
      textLength: this.editor.value.length,
    })
    if (direction) {
      const value = this.historyNav.navigate(
        this.history.getEntries(),
        direction,
      )
      if (value !== null) {
        e.preventDefault()
        this.editor.value = value
        this.edited()
        const caret = direction === 'previous' ? 0 : value.length
        this.editor.setSelectionRange(caret, caret)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void this.submit()
    }
  }
  private async submit() {
    const text = this.editor.value
    const references = skillReferences(text, this.picked)
    const visible = visibleDraftText(text)
    const leadingSkill =
      references.length > 0 &&
      !visibleDraftText(text.slice(0, references[0].start)).trim()
    if (
      this.running ||
      this.disabled ||
      this.pending.size ||
      !hasComposerText(visible)
    )
      return
    this.submitting = true
    this.refreshButtons()
    this.renderChips()
    const images = this.images.slice()
    const selection = this.includeSelection
      ? (this.selection?.read() ?? undefined)
      : undefined
    try {
      const attachments = this.attachments()
      const result = references.length
        ? await this.actions.submit(
            visible.trim(),
            images,
            attachments,
            selection,
            references.map(({ id }) => id),
            leadingSkill,
          )
        : await this.actions.submit(
            visible.trim(),
            images,
            attachments,
            selection,
          )
      if (!this.disposed && result === 'accepted') {
        this.historyNav.reset()
        if (this.editor.value === text) this.editor.value = ''
        this.picked.clear()
        for (const image of images) URL.revokeObjectURL(image.previewUrl)
        this.images = this.images.filter((image) => !images.includes(image))
        this.excluded = null
        this.includeSelection = true
        this.edited()
      }
    } catch {
      /* Keep the draft available for retry. */
    } finally {
      this.submitting = false
      if (!this.disposed) {
        this.refreshButtons()
        this.renderChips()
      }
    }
  }
  private renderToolbar() {
    const state = this.state
    if (!state) return
    const mode = state.mode?.current ?? 'build'
    const modes = state.mode?.available.length
      ? state.mode.available
      : [
          { id: 'build', name: 'Build' },
          { id: 'plan', name: 'Plan' },
        ]
    const choices = modes.map((item) => ({
      value: item.id,
      name:
        item.id === 'build'
          ? t('chat.modeBuild')
          : item.id === 'plan'
            ? t('chat.modePlan')
            : item.name,
      icon:
        item.id === 'plan'
          ? 'list-checks'
          : item.id === 'build'
            ? 'hammer'
            : 'wrench',
      description: item.description,
    }))
    this.modeSelect.update({
      value: mode,
      label: choices[0].name,
      choices,
      select: this.actions.mode,
    })
    const effort =
      state.configOptions.find((o) => o.category === 'thought_level') ??
      state.configOptions.find((o) => o.id === 'effort')
    this.updateConfig(this.effortSelect, effort, 'brain')
    this.updateConfig(
      this.modelSelect,
      state.configOptions.find((o) => o.category === 'model'),
    )
  }
  private updateConfig(
    select: ChatSelect,
    option?: SessionConfigOption,
    icon?: string,
  ) {
    if (option?.type !== 'select') {
      select.update()
      return
    }
    select.update({
      label: option.name,
      value: option.currentValue,
      choices: option.options.flatMap((item) =>
        'options' in item ? item.options : [item],
      ),
      icon,
      select: (value) => this.actions.config(option.id, value),
    })
  }
  closePickers() {
    this.modeSelect.close()
    this.effortSelect.close()
    this.modelSelect.close()
    this.picker.close(false)
  }
  dispose() {
    this.disposed = true
    this.resizeObserver?.disconnect()
    this.stopSelection?.()
    this.closePickers()
    for (const controller of this.pending.keys()) controller.abort()
    for (const image of this.images) URL.revokeObjectURL(image.previewUrl)
    this.root.remove()
  }
}
