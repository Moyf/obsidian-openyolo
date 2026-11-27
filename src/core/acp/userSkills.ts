import {
  type FileHandle,
  lstat,
  open,
  opendir,
  readlink,
  realpath,
} from 'node:fs/promises'
import { basename, dirname, join, parse, resolve, win32 } from 'node:path'

import { parseYaml } from 'obsidian'

export type UserSkill = { id: string; name: string; description?: string }

export const SKILL_ID_CHARS = String.raw`\p{L}\p{M}\p{N}._-`
const supportedId = new RegExp(`^[${SKILL_ID_CHARS}]{1,128}$`, 'u')
const isDrivePath = (value: string) => /^[a-z]:[\\/][^:]*$/i.test(value)

/** Only the native V2 peer's standard user sources, in registration order. */
export function userSkillRoots({
  platform,
  binary,
  cwd,
  extraArgs,
  peer,
  env,
}: {
  platform: string
  binary: string
  cwd: string
  extraArgs: readonly string[]
  peer: { name: string; version: string } | null
  env: NodeJS.ProcessEnv
}): string[] {
  if (
    platform !== 'win32' ||
    !isDrivePath(binary) ||
    !/^opencode2?\.(exe|cmd)$/i.test(win32.basename(binary)) ||
    !isDrivePath(cwd) ||
    extraArgs.length ||
    peer?.name.toLowerCase() !== 'opencode' ||
    !/^2\.\d+\.\d+(?:$|[-+])/.test(peer.version)
  )
    return []

  // With an explicit Windows spawn environment Node uses the first sorted key.
  const keys = Object.keys(env).sort()
  const get = (key: string) =>
    env[keys.find((k) => k.toUpperCase() === key) ?? '']
  const profile = get('USERPROFILE')
  const home = get('OPENCODE_TEST_HOME') ?? profile
  if (!profile || !home || !isDrivePath(profile) || !isDrivePath(home))
    return []
  const xdg = get('XDG_CONFIG_HOME') || win32.join(profile, '.config')
  const config = get('OPENCODE_CONFIG_DIR') ?? win32.join(xdg, 'opencode')
  if (!isDrivePath(config)) return []
  return [
    win32.join(home, '.claude', 'skills'),
    win32.join(home, '.agents', 'skills'),
    win32.join(config, 'skill'),
    win32.join(config, 'skills'),
  ]
}

const MAX_ENTRIES = 2048
const MAX_FILES = 256
const MAX_HEADER_BYTES = 8192
const MAX_DEPTH = 6
const ignored = new Set(['node_modules', 'venv', '__pycache__'])

async function plainDirectory(directory: string): Promise<boolean> {
  const expected = parse(directory).root
  if (!expected) return false
  // Do not let a linked ancestor silently turn a scan into another tree.
  const lineage: string[] = []
  for (let part = directory; part !== expected; part = dirname(part)) {
    lineage.push(part)
  }
  for (const part of lineage.reverse()) {
    if (!(await lstat(part)).isDirectory()) return false
  }
  const resolved = await realpath(directory)
  return process.platform === 'win32'
    ? directory.toLowerCase() === resolved.toLowerCase()
    : directory === resolved
}

async function skillFile(file: string): Promise<string | null> {
  try {
    const info = await lstat(file)
    if (info.isFile()) return file
    if (!info.isSymbolicLink()) return null
    const target = await localLinkTarget(file)
    return target && (await lstat(target)).isFile() ? target : null
  } catch {
    return null
  }
}

async function localLinkTarget(link: string): Promise<string | null> {
  const target = await readlink(link)
  // Node may give the target of a Windows junction a drive namespace prefix.
  const absolute = resolve(
    dirname(link),
    target.replace(/^\\\\\?\\(?=[a-z]:)/i, ''),
  )
  if (process.platform === 'win32' && !isDrivePath(absolute)) return null
  // Only a single link hop, with a normal local target and normal ancestors.
  if (!(await plainDirectory(dirname(absolute)))) return null
  return absolute
}

type Manifest = { logical: string; physical: string }

async function locateManifests(root: string): Promise<Manifest[]> {
  if (!(await plainDirectory(root))) return []
  const manifests: Manifest[] = []
  const queue = [{ directory: root, depth: 0 }]
  let remaining = MAX_ENTRIES
  for (const { directory, depth } of queue) {
    if (!remaining || manifests.length >= MAX_FILES) break
    try {
      const info = await lstat(directory)
      if (info.isSymbolicLink()) {
        const target = await localLinkTarget(directory)
        if (target && (await lstat(target)).isDirectory()) {
          const physical = join(target, 'SKILL.md')
          if (
            (await lstat(physical)).isFile() &&
            basename(await realpath(physical)) === 'SKILL.md'
          ) {
            manifests.push({ logical: join(directory, 'SKILL.md'), physical })
          }
        }
        // A linked leaf may be an installed skill; never enumerate its target.
        continue
      }
      if (!info.isDirectory()) continue
      const flat: Manifest[] = []
      const children: typeof queue = []
      let manifest: Manifest | null = null
      for await (const entry of await opendir(directory)) {
        if (--remaining < 0) break
        if (entry.name.startsWith('.') || ignored.has(entry.name)) continue
        const child = join(directory, entry.name)
        if (entry.name === 'SKILL.md') {
          const physical = await skillFile(child)
          if (physical) {
            manifest = { logical: child, physical }
            break
          }
        }
        if (depth === 0 && entry.name.endsWith('.md')) {
          const physical =
            flat.length < MAX_FILES ? await skillFile(child) : null
          if (physical) flat.push({ logical: child, physical })
        } else if (
          depth < MAX_DEPTH &&
          (entry.isDirectory() || entry.isSymbolicLink())
        ) {
          children.push({ directory: child, depth: depth + 1 })
        }
      }
      if (manifest) manifests.push(manifest)
      else {
        manifests.push(...flat.slice(0, MAX_FILES - manifests.length))
        queue.push(...children)
      }
      if (remaining < 0) break
    } catch {
      // A missing or unreadable entry is not a skill.
    }
  }
  return manifests.sort((a, b) =>
    a.logical < b.logical ? -1 : a.logical > b.logical ? 1 : 0,
  )
}

function oneLine(text: string, max: number): string {
  return text
    .replace(/[\s\p{Cf}\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, max)
}

async function readHeader(handle: FileHandle): Promise<string | null> {
  const buffer = Buffer.alloc(MAX_HEADER_BYTES)
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, 256, offset)
    offset += bytesRead
    const prefix = buffer.toString('utf8', 0, offset).replace(/^\uFEFF/, '')
    if (!prefix) return null
    if (!/^---\r?\n/.test(prefix)) return ''
    const header = /^---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(prefix)
    if (header?.index === 0 && (header[0].endsWith('\n') || bytesRead < 256)) {
      return header[1]
    }
    if (bytesRead < 256) return null
  }
  return null
}

async function readManifest({
  logical,
  physical,
}: Manifest): Promise<UserSkill | null> {
  const id =
    basename(logical) === 'SKILL.md'
      ? basename(dirname(logical))
      : basename(logical, '.md')
  if (!supportedId.test(id)) return null
  try {
    if (!(await lstat(physical)).isFile()) return null
    const handle = await open(physical, 'r')
    try {
      const header = await readHeader(handle)
      if (header === null) return null
      if (!header.trim()) return { id, name: id }
      const metadata = parseYaml(header) as unknown
      if (metadata == null) return { id, name: id }
      if (typeof metadata !== 'object' || Array.isArray(metadata)) return null
      const { name, description } = metadata as Record<string, unknown>
      if (name !== undefined && typeof name !== 'string') return null
      if (description !== undefined && typeof description !== 'string')
        return null
      return {
        id,
        name: (typeof name === 'string' && oneLine(name, 128)) || id,
        description:
          typeof description === 'string'
            ? oneLine(description, 240)
            : undefined,
      }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

export async function discoverUserSkills(
  roots: readonly string[],
): Promise<UserSkill[]> {
  const catalog = new Map<string, UserSkill>()
  for (const root of roots) {
    const manifests = await locateManifests(root).catch(() => [])
    for (const file of manifests) {
      const skill = await readManifest(file)
      if (skill) catalog.set(skill.id, skill)
    }
  }
  return [...catalog.values()].sort((a, b) => a.id.localeCompare(b.id))
}
