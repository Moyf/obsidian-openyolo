import fs, {
  link,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, parse } from 'node:path'

import {
  discoverSlashSkills,
  nativeVaultSkillDirectory,
  userSkillRoots,
} from './userSkills'

describe('native V2 user skill locations', () => {
  const launch = {
    platform: 'win32',
    binary: 'C:\\bin\\opencode2.CMD',
    cwd: 'H:\\fixture',
    extraArgs: [],
    peer: { name: 'OpenCode', version: '2.4.1' },
    env: { UserProfile: 'C:\\User', HOME: 'D:\\Other' },
  }

  it('uses the launch environment and native precedence', () => {
    expect(userSkillRoots(launch)).toEqual([
      'C:\\User\\.claude\\skills',
      'C:\\User\\.agents\\skills',
      'C:\\User\\.config\\opencode\\skill',
      'C:\\User\\.config\\opencode\\skills',
    ])
    expect(
      userSkillRoots({
        ...launch,
        env: { ...launch.env, XDG_CONFIG_HOME: 'D:\\config' },
      }).slice(-1),
    ).toEqual(['D:\\config\\opencode\\skills'])
    expect(
      userSkillRoots({
        ...launch,
        env: {
          ...launch.env,
          XDG_CONFIG_HOME: 'D:\\config',
          OPENCODE_CONFIG_DIR: 'E:\\custom',
        },
      }).slice(-1),
    ).toEqual(['E:\\custom\\skills'])
  })

  it('does not infer roots for a remote, custom or legacy launch', () => {
    for (const other of [
      { platform: 'linux' },
      { binary: 'C:\\bin\\wsl.exe' },
      { cwd: '\\\\wsl.localhost\\Ubuntu\\home' },
      { extraArgs: ['--attach', 'https://example.invalid'] },
      { peer: { name: 'OpenCode', version: '1.9.0' } },
      { env: { ...launch.env, OPENCODE_CONFIG_DIR: '.\\project' } },
      { env: { ...launch.env, OPENCODE_CONFIG_DIR: '\\\\remote\\user' } },
    ]) {
      expect(userSkillRoots({ ...launch, ...other })).toEqual([])
    }
  })

  it('uses only the exact agreed native Vault directory', () => {
    expect(nativeVaultSkillDirectory(launch.cwd, launch.cwd)).toBe(launch.cwd)
    expect(nativeVaultSkillDirectory(launch.cwd, 'H:\\other')).toBeUndefined()
    for (const cwd of [
      '\\\\remote\\share\\vault',
      '\\\\?\\UNC\\remote\\share\\vault',
      'H:relative',
      'H:\\vault\\.. \\other',
      'H:\\vault:stream',
    ]) {
      expect(nativeVaultSkillDirectory(cwd, cwd)).toBeUndefined()
    }
  })
})

describe('bounded slash skill metadata', () => {
  let temp: string
  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'openyolo-skill-test-'))
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await rm(temp, { recursive: true, force: true })
  })

  async function fixture(relative: string, content = 'Synthetic body\n') {
    const file = join(temp, relative)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
  }

  it('uses exact path IDs and returns only metadata from visible supported definitions', async () => {
    await fixture('claude/Review/SKILL.md', '---\nname: Compatibility\n---\n')
    await fixture(
      'agents/Review.md',
      '---\nname: Compatibility override\n---\n',
    )
    await fixture('config/alpha/Review/SKILL.md')
    await fixture(
      'config/zulu/Review/SKILL.md',
      '\uFEFF---\r\nname: Display name\r\ndescription: Test summary\r\n---\r\nPRIVATE BODY\n',
    )
    await fixture('config/zulu/Review/internal/SKILL.md')
    await fixture('config/lower/review/SKILL.md')
    await fixture('config/shortcut.md', '---\n---\nBody\n')
    await fixture('config/.hidden/SKILL.md')
    await fixture('config/node_modules/SKILL.md')
    await fixture('config/group/not-flat.md')
    await fixture('config/wrong-case/skill.md')
    await fixture('config/1/2/3/4/5/6/7/SKILL.md')
    await fixture(
      'config/unbounded/SKILL.md',
      `---\nname: ${'x'.repeat(9000)}\n---\n`,
    )
    const roots = ['claude', 'agents', 'missing', 'config'].map((name) =>
      join(temp, name),
    )
    const found = await discoverSlashSkills(roots)
    expect(found).toHaveLength(3)
    expect(found).toContainEqual({
      id: 'Review',
      name: 'Display name',
      description: 'Test summary',
    })
    expect(found).toContainEqual({ id: 'review', name: 'review' })
    expect(found).toContainEqual({ id: 'shortcut', name: 'shortcut' })
    expect(JSON.stringify(found)).not.toMatch(/PRIVATE BODY|SKILL\.md/)
  })

  it('probes a local linked leaf without traversing linked groups or roots', async () => {
    await fixture(
      'store/leaf/SKILL.md',
      '---\nname: Local installed skill\n---\n',
    )
    await fixture('store/leaf/support/SKILL.md')
    await fixture('store/group/would-leak/SKILL.md')
    await fixture('store/lowercase-manifest/skill.md')
    await fixture('skills/normal/SKILL.md')
    await symlink(
      join(temp, 'store/leaf'),
      join(temp, 'skills/local-alias'),
      'junction',
    )
    await symlink(
      join(temp, 'store/group'),
      join(temp, 'skills/group-alias'),
      'junction',
    )
    await symlink(
      join(temp, 'store/lowercase-manifest'),
      join(temp, 'skills/lowercase-alias'),
      'junction',
    )
    await symlink(join(temp, 'store'), join(temp, 'linked-root'), 'junction')
    const roots = ['skills', 'linked-root', 'linked-root/leaf'].map((name) =>
      join(temp, name),
    )
    expect(await discoverSlashSkills(roots)).toEqual([
      { id: 'local-alias', name: 'Local installed skill' },
      { id: 'normal', name: 'normal' },
    ])
  })

  const userRoots = () =>
    [
      'user/claude',
      'user/agents',
      'user/config/skill',
      'user/config/skills',
    ].map((root) => join(temp, root))

  it('interleaves exact Vault roots in V2 order and never scans an ancestor or nested vault', async () => {
    async function named(file: string, name: string) {
      await fixture(`${file}.md`, `---\nname: ${name}\n---\n`)
    }
    await named('user/claude/shared', 'User Claude')
    await named('library/vault/.claude/skills/shared', 'Vault Claude')
    await named('library/vault/.claude/skills/claude-only', 'Vault Claude')
    await named('user/agents/shared', 'User Agents')
    await named('user/agents/other', 'User Agents')
    await named('library/vault/.agents/skills/other', 'Vault Agents')
    await named('library/vault/.agents/skills/config', 'Vault Agents')
    await named('user/config/skills/config', 'User OpenCode')
    await named('user/config/skills/Review', 'User OpenCode')
    await named('library/vault/.opencode/skill/Review', 'Vault singular')
    await named('library/vault/.opencode/skills/Review', 'Vault plural')
    await named('library/vault/.opencode/skill/singular', 'Vault singular only')
    await named(
      'library/vault/.opencode/skills/lower/review/SKILL',
      'Lower case',
    )
    await named('library/.opencode/skills/ancestor', 'Ancestor')
    await named('library/vault/notes/.opencode/skills/descendant', 'Descendant')
    await named('library/vault/.agents/skill/not-supported', 'Not supported')
    await named('library/vault/skills/not-a-root', 'Not supported')
    await named('second/.opencode/skills/Review', 'Second Vault')

    const first = await discoverSlashSkills(
      userRoots(),
      join(temp, 'library/vault'),
    )
    expect(
      Object.fromEntries(
        first.map(({ id, name, scope }) => [id, [name, scope]]),
      ),
    ).toEqual({
      shared: ['User Agents', undefined],
      'claude-only': ['Vault Claude', 'vault'],
      other: ['Vault Agents', 'vault'],
      config: ['User OpenCode', undefined],
      Review: ['Vault plural', 'vault'],
      review: ['Lower case', 'vault'],
      singular: ['Vault singular only', 'vault'],
    })
    const second = await discoverSlashSkills(userRoots(), join(temp, 'second'))
    expect(second.map(({ id }) => id).sort()).toEqual([
      'Review',
      'config',
      'other',
      'shared',
    ])
    expect(second).toContainEqual(
      expect.objectContaining({
        id: 'Review',
        name: 'Second Vault',
        scope: 'vault',
      }),
    )
    expect(await discoverSlashSkills([], join(temp, 'second'))).toEqual([])
    expect(await discoverSlashSkills(userRoots())).toContainEqual(
      expect.objectContaining({ id: 'Review', name: 'User OpenCode' }),
    )
  })

  it('supports only direct contained Vault links and skips malformed manifests', async () => {
    const vault = join(temp, 'vault')
    const root = join(vault, '.opencode', 'skills')
    await fixture('vault/store/leaf/SKILL.md', '---\nname: Linked leaf\n---\n')
    await fixture('vault/store/group/invisible/SKILL.md')
    await fixture('vault/store/skills/invisible-ancestor/SKILL.md')
    await fixture('vault-other/outside/SKILL.md')
    await fixture('vault/.opencode/skills/ordinary/SKILL.md')
    await fixture(
      'vault/.opencode/skills/broken/SKILL.md',
      '---\nname: [broken\n---\n',
    )
    await fixture('vault/.opencode/skills/type.md', '---\nname: 15\n---\n')
    await fixture(
      'vault/.opencode/skills/too-long.md',
      `---\nname: ${'x'.repeat(9000)}\n---\n`,
    )
    await fixture('vault/.opencode/skills/wrong-case/skill.md')
    await fixture('vault/.opencode/skills/illegal id.md')
    await fixture('vault/.opencode/skills/1/2/3/4/5/6/7/SKILL.md')
    await symlink(join(vault, 'store', 'leaf'), join(root, 'alias'), 'junction')
    await symlink(
      join(vault, 'store', 'leaf', 'SKILL.md'),
      join(root, 'direct.md'),
      'file',
    )
    await symlink(
      join(temp, 'vault-other', 'outside', 'SKILL.md'),
      join(root, 'escaped-file.md'),
      'file',
    )
    await symlink(
      join(vault, 'store', 'group'),
      join(root, 'linked-group'),
      'junction',
    )
    await symlink(
      join(temp, 'vault-other', 'outside'),
      join(root, 'escape'),
      'junction',
    )
    await symlink(join(root, 'alias'), join(root, 'chain'), 'junction')
    await symlink(
      join(vault, 'store', 'group'),
      join(vault, '.opencode', 'skill'),
      'junction',
    )
    await symlink(join(vault, 'store'), join(vault, '.agents'), 'junction')
    await link(
      join(temp, 'vault-other', 'outside', 'SKILL.md'),
      join(root, 'hardlink.md'),
    )

    const originalReadlink = fs.readlink
    const networkLink = join(root, 'network')
    await symlink(join(vault, 'store', 'leaf'), networkLink, 'junction')
    const networkTarget =
      process.platform === 'win32'
        ? '\\\\?\\UNC\\never-contact.invalid\\share\\leaf'
        : '//never-contact.invalid/share/leaf'
    jest
      .spyOn(fs, 'readlink')
      .mockImplementation((path, options) =>
        path === networkLink
          ? Promise.resolve(networkTarget)
          : originalReadlink(path, options),
      )
    const lstat = jest.spyOn(fs, 'lstat')
    const found = await discoverSlashSkills(userRoots(), vault)
    expect(found).toEqual([
      expect.objectContaining({
        id: 'alias',
        name: 'Linked leaf',
        scope: 'vault',
      }),
      expect.objectContaining({
        id: 'direct',
        name: 'Linked leaf',
        scope: 'vault',
      }),
      { id: 'ordinary', name: 'ordinary', scope: 'vault' },
    ])
    expect(
      lstat.mock.calls.map(([path]) => String(path)).join('\n'),
    ).not.toMatch(/vault-other|never-contact/)
    const vaultAlias = join(temp, 'linked-vault')
    await symlink(vault, vaultAlias, 'junction')
    expect(await discoverSlashSkills(userRoots(), vaultAlias)).toEqual([])
  })

  const windowsOnly = process.platform === 'win32' ? it : it.skip
  windowsOnly(
    'only discovers explicitly trusted external skill leaves',
    async () => {
      const vault = join(temp, 'vault')
      const root = join(vault, '.claude', 'skills')
      const trusted = join(temp, 'trusted')
      await fixture('vault/.claude/skills/normal/SKILL.md')
      await fixture('trusted/one/SKILL.md', '---\nname: Trusted\n---\n')
      await fixture('trusted/two/SKILL.md')
      await fixture('trusted-other/escape/SKILL.md')
      await fixture('user/agents/one.md', '---\nname: Higher priority\n---\n')
      await symlink(join(trusted, 'one'), join(root, 'one'), 'junction')
      await symlink(join(trusted, 'two'), join(root, 'two'), 'junction')
      await symlink(
        join(temp, 'trusted-other', 'escape'),
        join(root, 'escape'),
        'junction',
      )
      await symlink(
        join(temp, 'trusted-other'),
        join(trusted, 'redirect'),
        'junction',
      )
      await symlink(
        join(trusted, 'redirect', 'escape'),
        join(root, 'chain'),
        'junction',
      )
      expect(
        (await discoverSlashSkills(userRoots(), vault)).map((item) => item.id),
      ).toEqual(['normal', 'one'])
      const skills = await discoverSlashSkills(userRoots(), vault, [trusted])
      expect(skills).toContainEqual({ id: 'two', name: 'two', scope: 'vault' })
      expect(skills).toContainEqual({
        id: 'one',
        name: 'Higher priority',
        description: undefined,
      })
      expect(skills.map((item) => item.id)).toEqual(['normal', 'one', 'two'])
    },
  )
  windowsOnly(
    'does not enter a mapped Vault drive that resolves to a network root',
    async () => {
      const vault = join(temp, 'vault')
      await fixture('vault/.opencode/skills/would-leak.md')
      const drive = parse(vault).root
      const originalRealpath = fs.realpath
      jest
        .spyOn(fs, 'realpath')
        .mockImplementation((path, options) =>
          path === drive
            ? Promise.resolve('\\\\never-contact.invalid\\share\\')
            : originalRealpath(path, options),
        )
      const lstat = jest.spyOn(fs, 'lstat')
      expect(await discoverSlashSkills(userRoots(), vault)).toEqual([])
      expect(
        lstat.mock.calls.map(([path]) => String(path)).join('\n'),
      ).not.toContain(vault)
    },
  )
})
