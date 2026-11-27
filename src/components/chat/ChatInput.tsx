import type {
  AvailableCommand,
  SessionConfigOption,
} from '@agentclientprotocol/sdk/unstable'
import {
  ArrowUp,
  FileText,
  Paperclip,
  Save,
  Square,
  TextSelect,
  X,
} from 'lucide-react'
import type { TFile } from 'obsidian'
import {
  KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useApp } from '../../contexts/app-context'
import { useInputHistory } from '../../contexts/input-history-context'
import { useLanguage } from '../../contexts/language-context'
import { useSettings } from '../../contexts/settings-context'
import type { SlashSkill } from '../../core/acp/userSkills'
import type { SessionModeState } from '../../types/chat'

import {
  type ComposerAttachment,
  type SubmitResult,
  buildComposerAttachments,
  hasComposerText,
  hasSlashCommandPrefix,
  isAutoAttachedCurrentNote,
  settleComposerDraft,
} from './composer'
import {
  type EditorSelectionInbox,
  type EditorSelectionSnapshot,
  selectionLineRange,
} from './editorSelection'
import {
  IMAGE_ATTACHMENT_LIMITS,
  type ImageAttachmentLimitReason,
  admitImageAttachments,
} from './imageAttachments'
import {
  InputHistoryNavigation,
  historyDirectionForKey,
} from './inputHistoryNavigation'
import { AttachedNote, NotePicker } from './NotePicker'
import { filterAndSortNoteFiles } from './notePickerSearch'
import {
  ConfigOptionSelect,
  EFFORT_ICON,
  ModeSelect,
  findConfigOption,
} from './selects'
import {
  replaceDraftRange,
  skillReferences,
  skillToken,
  slashAtCaret,
} from './skillReferences'
import { type SlashCandidate, SlashPicker } from './SlashPicker'
import { useActiveFile } from './useActiveFile'
import {
  type VaultFileMention,
  findVaultFileMention,
  isImeKey,
  isTextAttachmentName,
  removeVaultFileMention,
} from './vaultFileMention'
import { VaultFilePicker } from './VaultFilePicker'

export type InputImage = {
  mimeType: string
  data: string
  previewUrl: string
  size: number
}

export type { AttachedNote }

type ChatInputProps = {
  running: boolean
  disabled: boolean
  commands: AvailableCommand[]
  loadSkills?: () => Promise<SlashSkill[]>
  mode: SessionModeState | null
  configOptions: SessionConfigOption[]
  onModeChange: (modeId: string) => void
  onConfigOptionChange: (configId: string, value: string) => void
  onSubmit: (
    text: string,
    images: InputImage[],
    attachments: ComposerAttachment[],
    selection?: EditorSelectionSnapshot,
    skillIds?: string[],
  ) => Promise<SubmitResult>
  onCancel: () => void
  savingToNote?: boolean
  onSaveToNote?: () => void
  selectionInbox?: EditorSelectionInbox
}

function createAbortError(): Error {
  const error = new Error('Image read aborted')
  error.name = 'AbortError'
  return error
}

function readImageFile(file: File, signal: AbortSignal): Promise<InputImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    let settled = false
    let handleSignalAbort: () => void = () => undefined

    const cleanup = () => {
      signal.removeEventListener('abort', handleSignalAbort)
      reader.onload = null
      reader.onerror = null
      reader.onabort = null
    }
    const resolveOnce = (image: InputImage) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(image)
    }
    const rejectOnce = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    handleSignalAbort = () => {
      if (reader.readyState === 1) {
        reader.abort()
      } else {
        rejectOnce(createAbortError())
      }
    }

    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const match = result.match(/^data:([^;]+);base64,(.+)$/)
      if (!match) {
        rejectOnce(new Error('Failed to read image'))
        return
      }
      try {
        resolveOnce({
          mimeType: match[1],
          data: match[2],
          previewUrl: URL.createObjectURL(file),
          size: file.size,
        })
      } catch (error) {
        rejectOnce(
          error instanceof Error ? error : new Error('Failed to read image'),
        )
      }
    }
    reader.onerror = () => {
      rejectOnce(reader.error ?? new Error('Failed to read image'))
    }
    reader.onabort = () => rejectOnce(createAbortError())
    if (signal.aborted) {
      rejectOnce(createAbortError())
      return
    }
    signal.addEventListener('abort', handleSignalAbort, { once: true })
    reader.readAsDataURL(file)
  })
}

function revokeImagePreview(image: InputImage): void {
  URL.revokeObjectURL(image.previewUrl)
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function isTextLikeFile(file: File): boolean {
  return (
    file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    isTextAttachmentName(file.name)
  )
}

function resolveFilePath(file: File): string | null {
  try {
    const req = (window as unknown as { require?: (id: string) => unknown })
      .require
    const electron = req?.('electron') as
      { webUtils?: { getPathForFile?: (target: File) => string } } | undefined
    const resolved = electron?.webUtils?.getPathForFile?.(file)
    if (resolved) return resolved
  } catch {
    // fall through to the legacy property
  }
  return (file as File & { path?: string }).path ?? null
}

export const FILE_INPUT_ACCEPT =
  'image/*,text/*,.md,.markdown,.json,.jsonc,.csv,.tsv,.log,.yaml,.yml,.xml,.toml,.ini'

function ChatInput({
  running,
  disabled,
  commands,
  loadSkills,
  mode,
  configOptions,
  onModeChange,
  onConfigOptionChange,
  onSubmit,
  onCancel,
  savingToNote = false,
  onSaveToNote,
  selectionInbox,
}: ChatInputProps) {
  const app = useApp()
  const { t } = useLanguage()
  const { settings } = useSettings()
  const inputHistory = useInputHistory()
  const [text, setText] = useState('')
  const [images, setImages] = useState<InputImage[]>([])
  const [notes, setNotes] = useState<TFile[]>([])
  const [pathOnlyFiles, setPathOnlyFiles] = useState<TFile[]>([])
  const [externalFiles, setExternalFiles] = useState<AttachedNote[]>([])
  const [excludedCurrentPath, setExcludedCurrentPath] = useState<string | null>(
    null,
  )
  const [submitting, setSubmitting] = useState(false)
  const [readingImages, setReadingImages] = useState(false)
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [slash, setSlash] = useState<ReturnType<typeof slashAtCaret>>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [skillResults, setSkillResults] = useState<{
    loader: NonNullable<ChatInputProps['loadSkills']>
    items: SlashSkill[]
  }>()
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const slashObservation = useRef<{
    text: string
    start: number
    end: number
  } | null>(null)
  const editingReference = useRef(false)
  const slashId = useId()
  const [mention, setMention] = useState<VaultFileMention | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const mentionId = useId()
  const composingRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLDivElement>(null)
  const [editorSelection, setEditorSelection] =
    useState<EditorSelectionSnapshot | null>(null)
  const capturedSelection = useRef(false)
  const historyNavigation = useRef(new InputHistoryNavigation())
  const historyCaretRef = useRef<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const submittingRef = useRef(false)
  const mountedRef = useRef(true)
  const imagesRef = useRef<InputImage[]>([])
  const imageUsageRef = useRef({ count: 0, bytes: 0 })
  const pendingImageReadsRef = useRef(new Set<AbortController>())
  const activeFile = useActiveFile()

  const editText = (value: string) => {
    historyNavigation.current.reset()
    historyCaretRef.current = null
    setMention(null)
    setSlash(null)
    setText(value)
  }

  useLayoutEffect(() => {
    return selectionInbox?.connect(({ snapshot, explicit }) => {
      const textarea = textareaRef.current
      if (
        !textarea ||
        disabled ||
        submittingRef.current ||
        composingRef.current ||
        capturedSelection.current ||
        (!explicit && hasComposerText(textarea.value))
      )
        return
      capturedSelection.current = true
      setEditorSelection(snapshot)
    })
  }, [disabled, selectionInbox])

  const updateMention = (textarea: HTMLTextAreaElement) => {
    setMention(
      findVaultFileMention(
        textarea.value,
        textarea.selectionStart,
        textarea.selectionEnd,
      ),
    )
    setMentionIndex(0)
  }

  const updateSlash = (textarea: HTMLTextAreaElement, force = false) => {
    const { value, selectionStart: start, selectionEnd: end } = textarea
    const last = slashObservation.current
    if (
      !force &&
      last?.text === value &&
      last.start === start &&
      last.end === end
    )
      return
    slashObservation.current = { text: value, start, end }
    setSlash(slashAtCaret(value, start, end))
    setSlashIndex(0)
  }

  useLayoutEffect(() => {
    const caret = historyCaretRef.current
    if (caret === null) return
    textareaRef.current?.setSelectionRange(caret, caret)
    historyCaretRef.current = null
  }, [text])

  useEffect(() => {
    mountedRef.current = true
    const pendingReads = pendingImageReadsRef.current
    return () => {
      mountedRef.current = false
      for (const controller of pendingReads) {
        controller.abort()
      }
      pendingReads.clear()
      for (const image of imagesRef.current) revokeImagePreview(image)
      imagesRef.current = []
    }
  }, [])

  const currentNote =
    settings.attachCurrentNote &&
    activeFile &&
    activeFile.extension === 'md' &&
    activeFile.path !== excludedCurrentPath &&
    !notes.some((note) => note.path === activeFile.path)
      ? activeFile
      : null

  const activePath = activeFile?.path ?? null
  useEffect(() => {
    setExcludedCurrentPath(null)
  }, [activePath])

  const selectedNotePaths = useMemo(() => {
    const paths = new Set(notes.map((note) => note.path))
    if (currentNote) paths.add(currentNote.path)
    return paths
  }, [notes, currentNote])

  const attachedNotes = useMemo(
    () =>
      buildComposerAttachments(
        currentNote
          ? { path: currentNote.path, name: currentNote.basename }
          : null,
        notes.map((note) => ({
          path: note.path,
          name: note.extension === 'md' ? note.basename : note.name,
        })),
        externalFiles,
      ),
    [currentNote, notes, externalFiles],
  )
  const slashWithPaths = pathOnlyFiles.length > 0 && hasSlashCommandPrefix(text)
  const canSubmit = hasComposerText(text) && !slashWithPaths
  const pathOnlyLabel = t('chat.vaultFilePathOnly', 'Path only')

  const releaseImageUsage = (image: Pick<InputImage, 'size'>) => {
    imageUsageRef.current = {
      count: Math.max(0, imageUsageRef.current.count - 1),
      bytes: Math.max(0, imageUsageRef.current.bytes - image.size),
    }
  }

  const replaceImages = (next: InputImage[]) => {
    imagesRef.current = next
    setImages(next)
  }

  const removeImage = (image: InputImage) => {
    if (!imagesRef.current.includes(image)) return
    releaseImageUsage(image)
    revokeImagePreview(image)
    replaceImages(imagesRef.current.filter((item) => item !== image))
  }

  const limitMessage = (reason: ImageAttachmentLimitReason): string => {
    switch (reason) {
      case 'file_too_large':
        return t(
          'chat.imageTooLarge',
          `Each image must be ${IMAGE_ATTACHMENT_LIMITS.maxFileBytes / 1024 / 1024} MiB or smaller.`,
        )
      case 'count_limit':
        return t(
          'chat.imageCountLimit',
          `You can attach up to ${IMAGE_ATTACHMENT_LIMITS.maxCount} images.`,
        )
      case 'total_size_limit':
        return t(
          'chat.imageTotalLimit',
          `Image attachments can total up to ${IMAGE_ATTACHMENT_LIMITS.maxTotalBytes / 1024 / 1024} MiB.`,
        )
    }
  }

  const queueImageFiles = (files: readonly File[]) => {
    if (files.length === 0) return
    setAttachmentError(null)
    const admission = admitImageAttachments(
      files,
      imageUsageRef.current.count,
      imageUsageRef.current.bytes,
    )
    const rejectionMessages = [
      ...new Set(admission.rejected.map(({ reason }) => limitMessage(reason))),
    ]
    if (rejectionMessages.length > 0) {
      setAttachmentError(rejectionMessages.join(' '))
    }
    if (admission.accepted.length === 0) return

    setReadingImages(true)
    for (const file of admission.accepted) {
      imageUsageRef.current = {
        count: imageUsageRef.current.count + 1,
        bytes: imageUsageRef.current.bytes + file.size,
      }
      const controller = new AbortController()
      pendingImageReadsRef.current.add(controller)
      void readImageFile(file, controller.signal)
        .then((image) => {
          if (!mountedRef.current || controller.signal.aborted) {
            revokeImagePreview(image)
            releaseImageUsage(image)
            return
          }
          replaceImages([...imagesRef.current, image])
        })
        .catch((error: unknown) => {
          releaseImageUsage({ size: file.size })
          if (mountedRef.current && !isAbortError(error)) {
            setAttachmentError(
              t('chat.imageReadFailed', 'Could not read the selected image.'),
            )
          }
        })
        .finally(() => {
          pendingImageReadsRef.current.delete(controller)
          if (mountedRef.current && pendingImageReadsRef.current.size === 0) {
            setReadingImages(false)
          }
        })
    }
  }

  const toggleNote = (file: TFile) => {
    if (
      isAutoAttachedCurrentNote(
        settings.attachCurrentNote,
        activeFile?.path ?? null,
        file.path,
      )
    ) {
      setExcludedCurrentPath(
        selectedNotePaths.has(file.path) ? file.path : null,
      )
      setNotes((prev) => prev.filter((note) => note.path !== file.path))
      return
    }
    setNotes((prev) =>
      prev.some((note) => note.path === file.path)
        ? prev.filter((note) => note.path !== file.path)
        : [...prev, file],
    )
  }

  const removeNote = (file: TFile) => {
    if (
      isAutoAttachedCurrentNote(
        settings.attachCurrentNote,
        activePath,
        file.path,
      )
    ) {
      setExcludedCurrentPath(file.path)
    }
    setNotes((prev) => prev.filter((note) => note.path !== file.path))
  }

  const mentionOpen = mention !== null && !disabled && !submitting
  const indexedFiles = useMemo(
    () => (mentionOpen ? app.vault.getFiles() : []),
    [app, mentionOpen],
  )
  const mentionQuery = mention?.query ?? ''
  const mentionFiles = useMemo(
    () => filterAndSortNoteFiles(indexedFiles, mentionQuery, 8).files,
    [indexedFiles, mentionQuery],
  )

  const pickMentionFile = (candidate: TFile) => {
    const textarea = textareaRef.current
    if (!textarea || !mention || !mentionOpen || composingRef.current) return
    const token = findVaultFileMention(
      textarea.value,
      textarea.selectionStart,
      textarea.selectionEnd,
    )
    if (
      !token ||
      token.start !== mention.start ||
      token.end !== mention.end ||
      token.query !== mention.query
    ) {
      setMention(null)
      return
    }

    const file = app.vault.getFileByPath(candidate.path)
    if (!file) return

    if (!isTextAttachmentName(file.name)) {
      setPathOnlyFiles((prev) =>
        prev.some((item) => item.path === file.path) ? prev : [...prev, file],
      )
    } else if (currentNote?.path !== file.path) {
      setNotes((prev) =>
        prev.some((note) => note.path === file.path) ? prev : [...prev, file],
      )
    }
    editText(removeVaultFileMention(textarea.value, token))
    historyCaretRef.current = token.start
  }

  const slashEditing = Boolean(slash && !disabled && !submitting)
  const slashItems = useMemo<SlashCandidate[]>(() => {
    if (!slash || !slashEditing) return []
    const { start, query } = slash
    const matched =
      start === 0
        ? commands
            .filter(({ name }) => name.toLowerCase().includes(query))
            .slice(0, 8)
        : []
    const skills =
      skillResults && skillResults.loader === loadSkills
        ? skillResults.items
        : []
    const matchingSkills = skills
      .filter(({ id, name, description }) =>
        [id, name, description].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
      .sort(
        (a, b) =>
          Number(b.id.toLowerCase().startsWith(query)) -
          Number(a.id.toLowerCase().startsWith(query)),
      )
      .slice(0, 8)
    return [
      ...matched.map((item) => ({ kind: 'command' as const, item })),
      ...matchingSkills.map((item) => ({ kind: 'skill' as const, item })),
    ]
  }, [slash, slashEditing, commands, skillResults, loadSkills])

  useEffect(() => {
    if (!slashEditing || !loadSkills) return
    let current = true
    void loadSkills().then(
      (list) => {
        if (current) setSkillResults({ loader: loadSkills, items: list })
      },
      () => {
        if (current) setSkillResults({ loader: loadSkills, items: [] })
      },
    )
    return () => {
      current = false
    }
  }, [slashEditing, loadSkills])

  const references = useMemo(
    () => skillReferences(text, picked),
    [text, picked],
  )
  const syncMirror = (textarea: HTMLTextAreaElement) => {
    const mirror = mirrorRef.current
    if (!mirror) return
    mirror.setCssProps({
      '--yolo-skill-mirror-width': `${textarea.clientWidth}px`,
      '--yolo-skill-mirror-height': `${textarea.clientHeight}px`,
    })
    mirror.scrollTop = textarea.scrollTop
    mirror.scrollLeft = textarea.scrollLeft
  }

  const showMirror = references.length > 0
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    const Observer = textarea?.ownerDocument.defaultView?.ResizeObserver
    if (!showMirror || !textarea || !Observer) return
    const observer = new Observer(() => syncMirror(textarea))
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [showMirror])

  const replaceSlashRange = (
    textarea: HTMLTextAreaElement,
    start: number,
    end: number,
    value: string,
  ) => {
    editingReference.current = true
    try {
      const next = replaceDraftRange(textarea, start, end, value)
      editText(next)
      slashObservation.current = {
        text: next,
        start: textarea.selectionStart,
        end: textarea.selectionEnd,
      }
    } finally {
      editingReference.current = false
    }
  }

  const pickSlash = (candidate: SlashCandidate) => {
    const textarea = textareaRef.current
    if (!textarea || !slash || !slashEditing || composingRef.current) return
    const live = slashAtCaret(
      textarea.value,
      textarea.selectionStart,
      textarea.selectionEnd,
    )
    if (
      !live ||
      live.start !== slash.start ||
      live.end !== slash.end ||
      live.query !== slash.query
    )
      return
    const skill = candidate.kind === 'skill'
    const token = skill
      ? skillToken(candidate.item.id)
      : `/${candidate.item.name}`
    const spacing = live.end === textarea.value.length ? ' ' : ''
    replaceSlashRange(textarea, live.start, live.end, token + spacing)
    if (skill) setPicked((ids) => new Set([...ids, candidate.item.id]))
  }

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    // Reset the previous measured height before measuring the new content.
    textarea.setCssProps({ '--yolo-composer-height': 'auto' })
    textarea.setCssProps({
      '--yolo-composer-height': `${Math.min(textarea.scrollHeight, 160)}px`,
    })
    syncMirror(textarea)
  }, [text])

  const doSubmit = async () => {
    const trimmed = text.trim()
    if (
      running ||
      disabled ||
      composingRef.current ||
      submittingRef.current ||
      pendingImageReadsRef.current.size > 0 ||
      !canSubmit
    ) {
      return
    }

    submittingRef.current = true
    setSubmitting(true)
    setMention(null)
    setSlash(null)
    const draft = {
      text,
      images: imagesRef.current,
      notes,
      externalFiles,
      excludedCurrentPath,
    }
    try {
      const attachments: ComposerAttachment[] = [
        ...attachedNotes,
        ...pathOnlyFiles.map((file): ComposerAttachment => ({
          kind: 'vault-path',
          path: file.path,
        })),
      ]
      const result = references.length
        ? await onSubmit(
            trimmed,
            draft.images,
            attachments,
            editorSelection ?? undefined,
            references.map(({ id }) => id),
          )
        : editorSelection
          ? await onSubmit(trimmed, draft.images, attachments, editorSelection)
          : await onSubmit(trimmed, draft.images, attachments)
      if (!mountedRef.current) return
      const settled = settleComposerDraft(draft, result)
      if (settled !== draft) {
        capturedSelection.current = false
        setEditorSelection(null)
        setPicked(new Set())
        historyNavigation.current.reset()
        for (const image of draft.images) {
          releaseImageUsage(image)
          revokeImagePreview(image)
        }
        const remainingImages = imagesRef.current.filter(
          (image) => !draft.images.includes(image),
        )
        imagesRef.current = remainingImages
        setText((current) => (current === draft.text ? settled.text : current))
        setImages(remainingImages)
        setExcludedCurrentPath(settled.excludedCurrentPath)
      }
    } catch {
      // A rejected submission has failed; leave the draft intact for retry.
    } finally {
      submittingRef.current = false
      if (mountedRef.current) setSubmitting(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || isImeKey(event.nativeEvent)) return
    if (mentionOpen) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setMention(null)
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const direction = event.key === 'ArrowDown' ? 1 : -1
        setMentionIndex((index) =>
          Math.max(0, Math.min(index + direction, mentionFiles.length - 1)),
        )
        return
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        const file = mentionFiles[mentionIndex]
        if (file) pickMentionFile(file)
        return
      }
    }
    const textarea = event.currentTarget
    if (slashItems.length > 0) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setSlash(null)
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const direction = event.key === 'ArrowDown' ? 1 : -1
        setSlashIndex((index) =>
          Math.max(0, Math.min(index + direction, slashItems.length - 1)),
        )
        return
      }
      if (
        !event.shiftKey &&
        (event.key === 'Tab' || event.key === 'Enter') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault()
        const item = slashItems[slashIndex]
        if (item) pickSlash(item)
        return
      }
    }
    if (
      textarea.selectionStart === textarea.selectionEnd &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const caret = textarea.selectionStart
      const removing = references.find(
        ({ start, end }) =>
          (event.key === 'Backspace' && caret > start && caret <= end) ||
          (event.key === 'Delete' && caret >= start && caret < end),
      )
      if (removing) {
        event.preventDefault()
        replaceSlashRange(textarea, removing.start, removing.end, '')
        return
      }
    }
    const direction = historyDirectionForKey({
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      selectionStart: textarea.selectionStart,
      selectionEnd: textarea.selectionEnd,
      textLength: textarea.value.length,
    })
    if (direction) {
      const recalled = historyNavigation.current.navigate(
        inputHistory.getEntries(),
        direction,
      )
      if (recalled !== null) {
        event.preventDefault()
        const caret = direction === 'previous' ? 0 : recalled.length
        if (recalled === text) {
          textarea.setSelectionRange(caret, caret)
        } else {
          historyCaretRef.current = caret
          setText(recalled)
          setSlash(null)
        }
        return
      }
    }
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      void doSubmit()
    }
  }

  const handlePaste = (event: React.ClipboardEvent) => {
    const items = event.clipboardData?.items
    if (!items) return
    const imageFiles: File[] = []
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) imageFiles.push(file)
      }
    }
    if (imageFiles.length > 0) {
      event.preventDefault()
      queueImageFiles(imageFiles)
    }
  }

  const handleFiles = (files: FileList | null) => {
    if (!files) return
    const selectedFiles = Array.from(files)
    queueImageFiles(
      selectedFiles.filter((file) => file.type.startsWith('image/')),
    )
    for (const file of selectedFiles) {
      if (file.type.startsWith('image/')) continue
      if (isTextLikeFile(file)) {
        const absolutePath = resolveFilePath(file)
        if (absolutePath) {
          setExternalFiles((prev) =>
            prev.some((item) => item.path === absolutePath)
              ? prev
              : [...prev, { name: file.name, path: absolutePath }],
          )
        }
      }
    }
  }

  const modelOption = findConfigOption(configOptions, 'model')
  const selectionName = editorSelection?.path.split('/').pop()
  const selectionLines = selectionLineRange(editorSelection?.lines)
  const selectionSummary = [
    t('chat.selectedText', 'Selected text'),
    selectionName,
    selectionLines
      ? `${t('chat.selectionLinePrefix', 'L')}${selectionLines}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const effortOption =
    findConfigOption(configOptions, 'thought_level') ??
    configOptions.find((option) => option.id === 'effort') ??
    null

  return (
    <div className="yolo-chat-input-wrapper">
      {mentionOpen ? (
        <VaultFilePicker
          id={mentionId}
          files={mentionFiles}
          activeIndex={mentionIndex}
          onPick={pickMentionFile}
        />
      ) : slashItems.length > 0 ? (
        <SlashPicker
          id={slashId}
          items={slashItems}
          active={slashIndex}
          onPick={pickSlash}
        />
      ) : null}
      <div className="yolo-chat-user-input-container">
        <div className="yolo-chat-user-input-wrapper">
          {currentNote ||
          editorSelection ||
          notes.length > 0 ||
          pathOnlyFiles.length > 0 ||
          externalFiles.length > 0 ||
          images.length > 0 ? (
            <div className="yolo-chat-user-input-files">
              {currentNote ? (
                <span
                  className="yolo-acp-note-chip is-current"
                  title={currentNote.path}
                >
                  <button
                    type="button"
                    className="yolo-acp-note-chip__remove"
                    disabled={disabled || submitting}
                    aria-label={`${t('chat.removeAttachment', 'Remove attachment')}: ${currentNote.basename}`}
                    onClick={() => setExcludedCurrentPath(currentNote.path)}
                  >
                    <X size={12} />
                  </button>
                  <FileText size={12} className="yolo-acp-note-chip__icon" />
                  <span className="yolo-acp-note-chip__name">
                    {currentNote.basename}
                  </span>
                </span>
              ) : null}
              {editorSelection ? (
                <span
                  className="yolo-acp-note-chip is-selection"
                  title={`${selectionSummary}\n${editorSelection.path}`}
                >
                  <button
                    type="button"
                    className="yolo-acp-note-chip__remove"
                    disabled={disabled || submitting}
                    aria-label={t(
                      'chat.removeSelectedText',
                      'Remove selected text',
                    )}
                    onClick={() => setEditorSelection(null)}
                  >
                    <X size={12} />
                  </button>
                  <TextSelect size={12} className="yolo-acp-note-chip__icon" />
                  <span className="yolo-acp-note-chip__name">
                    {selectionSummary}
                  </span>
                </span>
              ) : null}
              {notes.map((note) => (
                <span
                  key={note.path}
                  className="yolo-acp-note-chip"
                  title={note.path}
                >
                  <button
                    type="button"
                    className="yolo-acp-note-chip__remove"
                    disabled={disabled || submitting}
                    aria-label={`${t('chat.removeAttachment', 'Remove attachment')}: ${note.extension === 'md' ? note.basename : note.name}`}
                    onClick={() => removeNote(note)}
                  >
                    <X size={12} />
                  </button>
                  <FileText size={12} className="yolo-acp-note-chip__icon" />
                  <span className="yolo-acp-note-chip__name">
                    {note.extension === 'md' ? note.basename : note.name}
                  </span>
                </span>
              ))}
              {pathOnlyFiles.map((file) => (
                <span
                  key={file.path}
                  className="yolo-acp-note-chip"
                  title={file.path}
                >
                  <button
                    type="button"
                    className="yolo-acp-note-chip__remove"
                    disabled={disabled || submitting}
                    aria-label={`${t('chat.removeAttachment', 'Remove attachment')}: ${file.path} (${pathOnlyLabel})`}
                    onClick={() => {
                      setPathOnlyFiles((prev) =>
                        prev.filter((item) => item.path !== file.path),
                      )
                      textareaRef.current?.focus()
                    }}
                  >
                    <X size={12} />
                  </button>
                  <span className="yolo-acp-note-chip__name">{file.name}</span>
                  <span className="yolo-acp-path-only-label">
                    {pathOnlyLabel}
                  </span>
                </span>
              ))}
              {externalFiles.map((file) => (
                <span
                  key={file.path}
                  className="yolo-acp-note-chip"
                  title={file.path}
                >
                  <button
                    type="button"
                    className="yolo-acp-note-chip__remove"
                    disabled={disabled || submitting}
                    aria-label={`${t('chat.removeAttachment', 'Remove attachment')}: ${file.name}`}
                    onClick={() =>
                      setExternalFiles((prev) =>
                        prev.filter((item) => item.path !== file.path),
                      )
                    }
                  >
                    <X size={12} />
                  </button>
                  <Paperclip size={12} className="yolo-acp-note-chip__icon" />
                  <span className="yolo-acp-note-chip__name">{file.name}</span>
                </span>
              ))}
              {images.map((image, index) => (
                <div key={image.previewUrl} className="yolo-acp-input-image">
                  <img
                    src={image.previewUrl}
                    alt={`${t('chat.attachedImage', 'Attached image')} ${index + 1}`}
                  />
                  <button
                    type="button"
                    className="yolo-acp-input-image-remove"
                    disabled={disabled || submitting}
                    aria-label={`${t('chat.removeImage', 'Remove image')} ${index + 1}`}
                    onClick={() => removeImage(image)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {attachmentError ? (
            <div className="yolo-acp-attachment-error" role="alert">
              {attachmentError}
            </div>
          ) : null}
          {readingImages ? (
            <div className="yolo-acp-attachment-status" role="status">
              {t('chat.imageReading')}
            </div>
          ) : null}
          {slashWithPaths ? (
            <div className="yolo-acp-attachment-status" role="status">
              {t(
                'chat.vaultPathSlashConflict',
                'Remove path-only attachments before sending a slash command.',
              )}
            </div>
          ) : null}
          <div className="yolo-chat-user-input-editor">
            {references.length > 0 && (
              <div
                className="yolo-acp-skill-mirror"
                aria-hidden="true"
                ref={mirrorRef}
              >
                {references.map(({ start, end }, index) => (
                  <span key={start}>
                    {text.slice(references[index - 1]?.end ?? 0, start)}
                    <mark>{text.slice(start, end)}</mark>
                  </span>
                ))}
                {text.slice(references[references.length - 1].end)}
                {text.endsWith('\n') ? '\u200b' : null}
              </div>
            )}
            <textarea
              ref={textareaRef}
              className="yolo-acp-textarea"
              placeholder={t('chat.inputPlaceholder', 'Ask anything…')}
              aria-label={t('chat.inputPlaceholder', 'Ask anything…')}
              aria-haspopup={
                mentionOpen || slashItems.length ? 'listbox' : undefined
              }
              aria-expanded={mentionOpen || slashItems.length > 0}
              aria-controls={
                mentionOpen
                  ? mentionId
                  : slashItems.length
                    ? slashId
                    : undefined
              }
              aria-activedescendant={
                mentionOpen && mentionFiles[mentionIndex]
                  ? `${mentionId}-${mentionIndex}`
                  : slashItems[slashIndex]
                    ? `${slashId}-${slashIndex}`
                    : undefined
              }
              value={text}
              rows={1}
              disabled={disabled || submitting}
              onChange={(event) => {
                editText(event.target.value)
                if (!composingRef.current && !editingReference.current) {
                  updateMention(event.target)
                  const inputType = (event.nativeEvent as InputEvent).inputType
                  if (
                    inputType === 'historyUndo' ||
                    inputType === 'historyRedo'
                  ) {
                    slashObservation.current = {
                      text: event.target.value,
                      start: event.target.selectionStart,
                      end: event.target.selectionEnd,
                    }
                  } else updateSlash(event.target, true)
                }
              }}
              onSelect={(event) => {
                if (
                  mention &&
                  (event.currentTarget.selectionStart !== mention.end ||
                    event.currentTarget.selectionEnd !== mention.end)
                ) {
                  setMention(null)
                }
                if (!composingRef.current && !editingReference.current)
                  updateSlash(event.currentTarget)
              }}
              onClick={(event) => {
                if (!composingRef.current) updateSlash(event.currentTarget)
              }}
              onScroll={(event) => syncMirror(event.currentTarget)}
              onBlur={() => {
                setMention(null)
                setSlash(null)
                slashObservation.current = null
              }}
              onCompositionStart={() => {
                composingRef.current = true
                setMention(null)
                setSlash(null)
              }}
              onCompositionEnd={(event) => {
                composingRef.current = false
                updateMention(event.currentTarget)
                updateSlash(event.currentTarget, true)
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
            />
          </div>
          <div className="yolo-chat-user-input-send-row">
            <NotePicker
              selected={selectedNotePaths}
              disabled={disabled || submitting}
              onToggle={toggleNote}
              onPickFile={() => fileInputRef.current?.click()}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept={FILE_INPUT_ACCEPT}
              multiple
              disabled={disabled || submitting}
              style={{ display: 'none' }}
              onChange={(event) => {
                handleFiles(event.target.files)
                event.target.value = ''
              }}
            />
            <div className="yolo-chat-user-input-send-row__right">
              {running ? (
                <button
                  type="button"
                  className="yolo-chat-user-input-submit-button-circle is-stop"
                  title={t('chat.stopGenerating', 'Stop')}
                  aria-label={t('chat.stopGenerating', 'Stop')}
                  onClick={onCancel}
                >
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  className="yolo-chat-user-input-submit-button-circle"
                  title={t('common.send', 'Send')}
                  aria-label={t('common.send', 'Send')}
                  onClick={() => void doSubmit()}
                  disabled={
                    disabled || submitting || readingImages || !canSubmit
                  }
                >
                  <ArrowUp size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="yolo-chat-user-input-toolbar">
        <div className="yolo-chat-user-input-toolbar__left">
          <ModeSelect
            current={mode?.current ?? 'build'}
            available={mode?.available ?? []}
            onChange={onModeChange}
          />
          {onSaveToNote ? (
            <button
              type="button"
              className="yolo-chat-toolbar-icon-button"
              title={t('chat.saveToNote')}
              aria-label={t('chat.saveToNote')}
              disabled={savingToNote}
              onClick={onSaveToNote}
            >
              <Save size={14} />
            </button>
          ) : null}
        </div>
        <div className="yolo-chat-user-input-toolbar__right">
          {effortOption ? (
            <ConfigOptionSelect
              option={effortOption}
              icon={EFFORT_ICON}
              onChange={(value) => onConfigOptionChange(effortOption.id, value)}
            />
          ) : null}
          {modelOption ? (
            <ConfigOptionSelect
              option={modelOption}
              searchable
              onChange={(value) => onConfigOptionChange(modelOption.id, value)}
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default ChatInput
