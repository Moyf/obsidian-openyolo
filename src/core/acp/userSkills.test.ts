import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { discoverUserSkills, userSkillRoots } from './userSkills'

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
})

describe('bounded user skill metadata', () => {
  let temp: string
  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'openyolo-skill-test-'))
  })
  afterEach(async () => {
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
    const found = await discoverUserSkills(roots)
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
    expect(await discoverUserSkills(roots)).toEqual([
      { id: 'local-alias', name: 'Local installed skill' },
      { id: 'normal', name: 'normal' },
    ])
  })
})
