import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DESKTOP_PROFILES_FILE,
  isDesktopProfileId,
  listConversations,
  parseDesktopSessionEntries,
  readDesktopProfiles,
  readDesktopProfileState,
  replaceProfileConversations,
  writeDesktopProfileState,
} from '../src/profiles.ts'

const roots: string[] = []
function home(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-desktop-profiles-'))
  roots.push(root)
  return root
}
function nativeProfile(homePath: string, id: string, bundles: readonly string[]): void {
  const directory = join(homePath, 'profiles', id)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'package.json'), JSON.stringify({
    name: `dsh-profile-${id}`,
    private: true,
    dsh: { profile: { bundles } },
  }))
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('desktop native profile registry', () => {
  it('defaults to the reserved desktop profile with its existing data roots', () => {
    const root = home()
    nativeProfile(root, 'desktop', ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host'])
    const registry = readDesktopProfiles(root)
    expect(registry.defaultProfile).toBe('desktop')
    expect(registry.profiles).toEqual([expect.objectContaining({
      id: 'desktop', name: 'Desktop', default: true,
      sessionRoot: join(root, 'sessions'), storageRoot: join(root, 'storages'),
    })])
  })

  it('takes labels and order from metadata while plugins remain native profile data', () => {
    const root = home()
    writeFileSync(join(root, DESKTOP_PROFILES_FILE), JSON.stringify({
      version: 1,
      defaultProfile: 'work',
      profiles: [
        { id: 'work', name: 'Work', description: 'Projects and mail' },
        { id: 'coding', name: 'Coding' },
      ],
    }))
    const registry = readDesktopProfiles(root)
    expect(registry.defaultProfile).toBe('work')
    expect(registry.profiles.map(profile => profile.name)).toEqual(['Work', 'Coding', 'Desktop'])
    expect(registry.profiles[0]).toMatchObject({
      id: 'work', description: 'Projects and mail', default: true,
      sessionRoot: join(root, 'profile-data', 'work', 'sessions'),
      storageRoot: join(root, 'profile-data', 'work', 'storages'),
      profileDir: join(root, 'profiles', 'work'),
    })
    expect(registry.profiles[1]?.sessionRoot).not.toBe(registry.profiles[0]?.sessionRoot)
  })

  it('discovers additional Desktop-host-capable native profiles without listing other native profiles', () => {
    const root = home()
    nativeProfile(root, 'research', ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host'])
    nativeProfile(root, 'web', ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
    expect(readDesktopProfiles(root).profiles.map(profile => profile.id)).toEqual(['desktop', 'research'])
  })

  it('rejects traversal, duplicate metadata ids, and symlinked native profile directories', () => {
    expect(isDesktopProfileId('../escape')).toBe(false)
    expect(isDesktopProfileId('work/other')).toBe(false)
    expect(isDesktopProfileId('research-2026')).toBe(true)
    const root = home()
    nativeProfile(root, 'real', ['@deepseek-ai/dsh-desktop-host'])
    symlinkSync(join(root, 'profiles', 'real'), join(root, 'profiles', 'linked'), 'junction')
    expect(readDesktopProfiles(root).profiles.map(profile => profile.id)).not.toContain('linked')
    writeFileSync(join(root, DESKTOP_PROFILES_FILE), JSON.stringify({ version: 1, profiles: [{ id: 'linked' }] }))
    expect(() => readDesktopProfiles(root)).toThrow(/regular directory/)

    writeFileSync(join(root, DESKTOP_PROFILES_FILE), JSON.stringify({
      version: 1,
      profiles: [{ id: 'work' }, { id: 'work' }],
    }))
    expect(() => readDesktopProfiles(root)).toThrow(/duplicate profile id/)
    writeFileSync(join(root, DESKTOP_PROFILES_FILE), JSON.stringify({ version: 1, profiles: [{ id: '../escape' }] }))
    expect(() => readDesktopProfiles(root)).toThrow(/invalid/)
  })
})

describe('desktop conversation cache and selected Profile', () => {
  it('round-trips the selected Profile and cached rows, while damaged state is only a cache miss', () => {
    const root = home()
    const state = replaceProfileConversations({ version: 1, conversations: {} }, 'work', [
      { sessionId: 's-1', title: 'Plan', updatedAt: 20, running: true },
    ], 'work')
    writeDesktopProfileState(root, state)
    expect(readDesktopProfileState(root)).toEqual(state)
    writeFileSync(join(root, 'desktop-profile-state.json'), '{invalid')
    expect(readDesktopProfileState(root)).toEqual({ version: 1, conversations: {} })
  })

  it('drops malformed Host rows, merges by Profile, sorts recent first, and hides removed Profiles', () => {
    const root = home()
    writeFileSync(join(root, DESKTOP_PROFILES_FILE), JSON.stringify({
      version: 1,
      profiles: [{ id: 'work' }, { id: 'coding' }],
    }))
    const registry = readDesktopProfiles(root)
    const parsed = parseDesktopSessionEntries([
      { sessionId: 's-work', title: 'Planning', updatedAt: 20, running: false },
      { sessionId: 's-code', title: 'Fix', updatedAt: 30, running: true },
      { sessionId: '', updatedAt: 1, running: false },
      { nonsense: true },
    ])
    expect(parsed).toHaveLength(2)
    let state = replaceProfileConversations({ version: 1, conversations: {} }, 'work', parsed.slice(0, 1))
    state = replaceProfileConversations(state, 'coding', [
      { sessionId: 's-code', title: 'Fix', updatedAt: 30, running: true },
    ])
    expect(listConversations(state, registry.profiles).map(entry => entry.sessionId)).toEqual(['s-code', 's-work'])
    expect(listConversations(state, registry.profiles.filter(profile => profile.id === 'work')).map(entry => entry.sessionId))
      .toEqual(['s-work'])
  })
})
