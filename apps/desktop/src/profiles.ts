/** Desktop-managed native DSH profiles, their private data roots, and the cross-profile conversation catalog. */

import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'

/** Optional Desktop metadata beside the shared Harness home. Native profile manifests remain authoritative for composition. */
export const DESKTOP_PROFILES_FILE = 'desktop-profiles.json'
/** Desktop-owned selection and derivable conversation cache; never consulted for plugin composition. */
export const DESKTOP_PROFILE_STATE_FILE = 'desktop-profile-state.json'
/** The built-in native profile whose existing data roots remain stable across this change. */
export const DEFAULT_DESKTOP_PROFILE = 'desktop'
const DESKTOP_HOST_BUNDLE = '@deepseek-ai/dsh-desktop-host'
const PROFILE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const profileIdSchema = z.string().regex(PROFILE_ID).refine(value => value !== 'node_modules', 'invalid Desktop Profile id')

const metadataSchema = z.object({
  version: z.literal(1),
  defaultProfile: profileIdSchema.optional(),
  profiles: z.array(z.object({
    id: profileIdSchema,
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().min(1).max(240).optional(),
  })).default([]),
})

const sessionSchema = z.object({
  sessionId: z.string().min(1).max(512),
  title: z.string().optional(),
  cwd: z.string().optional(),
  updatedAt: z.number().finite(),
  running: z.boolean(),
})

const stateSchema = z.object({
  version: z.literal(1),
  activeProfile: profileIdSchema.optional(),
  conversations: z.record(z.string(), z.array(sessionSchema.extend({ profileId: profileIdSchema }))).default({}),
})

/** One host-selected native profile and the filesystem roots its Host exclusively owns. */
export interface DesktopProfileRecord {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly profileDir: string
  readonly sessionRoot: string
  readonly storageRoot: string
  readonly default: boolean
}

/** Profiles offered by the Desktop window in presentation order. */
export interface DesktopProfileRegistry {
  readonly defaultProfile: string
  readonly profiles: readonly DesktopProfileRecord[]
}

/** One non-blank top-level conversation shown in the cross-profile Desktop list. */
export interface DesktopConversationRecord {
  readonly profileId: string
  readonly sessionId: string
  readonly title: string
  readonly cwd?: string
  readonly updatedAt: number
  readonly running: boolean
}

/** Persisted selected Profile and cached conversation rows, reconstructible from each Host's session list. */
export interface DesktopProfileState {
  readonly version: 1
  readonly activeProfile?: string
  readonly conversations: Readonly<Record<string, readonly DesktopConversationRecord[]>>
}

/** Profile choice information rendered by the Desktop switcher. */
export interface DesktopProfileSummary {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly default: boolean
  readonly active: boolean
}

/** Current Profile, selectable native Profiles, and cached cross-profile conversations. */
export interface DesktopProfileSnapshot {
  readonly activeProfileId: string
  readonly profiles: readonly DesktopProfileSummary[]
  readonly conversations: readonly DesktopConversationRecord[]
}

interface ProfileMetadata {
  readonly id: string
  readonly name?: string | undefined
  readonly description?: string | undefined
}

/** Reject IDs that could escape the profiles directory or confuse a native profile name. */
export function isDesktopProfileId(value: string): boolean {
  return value !== 'node_modules' && PROFILE_ID.test(value)
}

function readBundles(profileDir: string): readonly string[] {
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
    if (typeof manifest !== 'object' || manifest === null || !('dsh' in manifest)) return []
    const dsh = manifest.dsh
    if (typeof dsh !== 'object' || dsh === null || !('profile' in dsh)) return []
    const profile = dsh.profile
    if (typeof profile !== 'object' || profile === null || !('bundles' in profile) || !Array.isArray(profile.bundles)) return []
    return profile.bundles.filter((item): item is string => typeof item === 'string')
  } catch (_error) {
    // A missing or invalid manifest is not a Desktop-host-capable native profile.
    return []
  }
}

function isManagedProfileDirectory(profileDir: string): boolean {
  try {
    const stat = lstatSync(profileDir)
    return !stat.isSymbolicLink() && stat.isDirectory()
  } catch (_error) {
    return false
  }
}

function profileRecord(home: string, metadata: ProfileMetadata, defaultProfile: string): DesktopProfileRecord {
  const profileDir = join(home, 'profiles', metadata.id)
  const legacy = metadata.id === DEFAULT_DESKTOP_PROFILE
  return {
    id: metadata.id,
    name: metadata.name ?? metadata.id,
    ...(metadata.description === undefined ? {} : { description: metadata.description }),
    profileDir,
    sessionRoot: legacy ? join(home, 'sessions') : join(home, 'profile-data', metadata.id, 'sessions'),
    storageRoot: legacy ? join(home, 'storages') : join(home, 'profile-data', metadata.id, 'storages'),
    default: metadata.id === defaultProfile,
  }
}

function readMetadata(home: string): { metadata: readonly ProfileMetadata[]; defaultProfile?: string } {
  const file = join(home, DESKTOP_PROFILES_FILE)
  if (!existsSync(file)) return { metadata: [] }
  const parsed = metadataSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
  if (!parsed.success) {
    throw new Error(`desktop profiles: invalid ${DESKTOP_PROFILES_FILE}: ${parsed.error.message}`)
  }
  const seen = new Set<string>()
  for (const profile of parsed.data.profiles) {
    if (seen.has(profile.id)) throw new Error(`desktop profiles: duplicate profile id "${profile.id}"`)
    seen.add(profile.id)
  }
  return {
    metadata: parsed.data.profiles,
    ...(parsed.data.defaultProfile === undefined ? {} : { defaultProfile: parsed.data.defaultProfile }),
  }
}

/**
 * Read native Desktop-capable profiles and optional display metadata.
 * The metadata file never supplies bundles or installed packages; a native profile manifest is the only composition authority.
 * @param home - shared DSH home.
 * @returns profiles sorted in metadata order, followed by discovered Desktop-host-capable native profiles.
 */
export function readDesktopProfiles(home: string): DesktopProfileRegistry {
  const { metadata, defaultProfile } = readMetadata(home)
  const profiles: ProfileMetadata[] = []
  const seen = new Set<string>()
  const profilesDir = join(home, 'profiles')
  for (const item of metadata) {
    const profileDir = join(profilesDir, item.id)
    if (existsSync(profileDir)) {
      const stat = lstatSync(profileDir)
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`desktop profiles: profile directory for "${item.id}" must be a regular directory`)
      }
    }
    profiles.push(item)
    seen.add(item.id)
  }
  let names: string[] = []
  try {
    names = readdirSync(profilesDir).sort((left, right) => left.localeCompare(right))
  } catch (_error) {
    // The home may not have been initialized yet.
  }
  if (!seen.has(DEFAULT_DESKTOP_PROFILE)) {
    profiles.push({ id: DEFAULT_DESKTOP_PROFILE, name: 'Desktop' })
    seen.add(DEFAULT_DESKTOP_PROFILE)
  }
  for (const id of names) {
    if (!isDesktopProfileId(id) || seen.has(id)) continue
    const profileDir = join(profilesDir, id)
    if (!isManagedProfileDirectory(profileDir) || !readBundles(profileDir).includes(DESKTOP_HOST_BUNDLE)) continue
    profiles.push({ id })
    seen.add(id)
  }
  const selectedDefault = defaultProfile !== undefined && seen.has(defaultProfile)
    ? defaultProfile
    : seen.has(DEFAULT_DESKTOP_PROFILE) ? DEFAULT_DESKTOP_PROFILE : profiles[0]?.id
  if (selectedDefault === undefined) throw new Error('desktop profiles: no selectable native profile')
  return {
    defaultProfile: selectedDefault,
    profiles: profiles.map(item => profileRecord(home, item, selectedDefault)),
  }
}

/**
 * Read the last selected Profile and cached conversation rows. A damaged presentation cache falls back to empty state.
 * @param home - shared DSH home.
 * @returns validated state.
 */
export function readDesktopProfileState(home: string): DesktopProfileState {
  const file = join(home, DESKTOP_PROFILE_STATE_FILE)
  if (!existsSync(file)) return { version: 1, conversations: {} }
  try {
    const parsed = stateSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    if (!parsed.success) return { version: 1, conversations: {} }
    const conversations: Record<string, DesktopConversationRecord[]> = {}
    for (const [profileId, entries] of Object.entries(parsed.data.conversations)) {
      conversations[profileId] = entries.map(entry => ({
        profileId: entry.profileId,
        sessionId: entry.sessionId,
        title: entry.title ?? entry.sessionId,
        updatedAt: entry.updatedAt,
        running: entry.running,
        ...(entry.cwd === undefined ? {} : { cwd: entry.cwd }),
      }))
    }
    return {
      version: 1,
      ...(parsed.data.activeProfile === undefined ? {} : { activeProfile: parsed.data.activeProfile }),
      conversations,
    }
  } catch (_error) {
    // This file is a selection hint and derived cache; native session roots remain authoritative.
    return { version: 1, conversations: {} }
  }
}

/**
 * Persist selected Profile and conversation cache using a same-directory rename.
 * @param home - shared DSH home.
 * @param state - state to persist.
 */
export function writeDesktopProfileState(home: string, state: DesktopProfileState): void {
  mkdirSync(home, { recursive: true })
  const file = join(home, DESKTOP_PROFILE_STATE_FILE)
  const temporary = join(home, `${DESKTOP_PROFILE_STATE_FILE}.${String(process.pid)}.${randomUUID()}.tmp`)
  writeFileSync(temporary, `${JSON.stringify(state, undefined, 2)}\n`, { mode: 0o600 })
  renameSync(temporary, file)
}

/**
 * Parse entries returned by a Profile Host before they enter the Desktop-owned conversation cache.
 * @param value - untrusted Host result.
 * @returns validated session entries.
 */
export function parseDesktopSessionEntries(value: readonly unknown[]): Omit<DesktopConversationRecord, 'profileId'>[] {
  const entries: Omit<DesktopConversationRecord, 'profileId'>[] = []
  for (const candidate of value) {
    const parsed = sessionSchema.safeParse(candidate)
    if (!parsed.success) continue
    const title = parsed.data.title
      ?? (parsed.data.cwd === undefined ? undefined : basename(parsed.data.cwd))
      ?? parsed.data.sessionId
    entries.push({
      sessionId: parsed.data.sessionId,
      title: title === '' ? parsed.data.sessionId : title,
      updatedAt: parsed.data.updatedAt,
      running: parsed.data.running,
      ...(parsed.data.cwd === undefined ? {} : { cwd: parsed.data.cwd }),
    })
  }
  return entries
}

/**
 * Replace one Profile's cached session rows and keep the aggregate ordered by recent activity.
 * @param state - previous state.
 * @param profileId - owner of the reported rows.
 * @param entries - rows reported by the Profile's running Host.
 * @param activeProfile - optional newly selected Profile.
 * @returns next state.
 */
export function replaceProfileConversations(
  state: DesktopProfileState,
  profileId: string,
  entries: readonly Omit<DesktopConversationRecord, 'profileId'>[],
  activeProfile?: string,
): DesktopProfileState {
  return {
    version: 1,
    ...((activeProfile ?? state.activeProfile) === undefined ? {} : { activeProfile: activeProfile ?? state.activeProfile }),
    conversations: {
      ...state.conversations,
      [profileId]: entries.map(entry => ({ ...entry, profileId })),
    },
  }
}

/**
 * Flatten cached rows into the order presented by the Desktop switcher.
 * @param state - validated Desktop state.
 * @param profiles - currently available Profiles; rows for removed Profiles are omitted.
 * @returns recent conversations across Profiles.
 */
export function listConversations(
  state: DesktopProfileState,
  profiles: readonly DesktopProfileRecord[],
): DesktopConversationRecord[] {
  const available = new Set(profiles.map(profile => profile.id))
  return Object.values(state.conversations)
    .flat()
    .filter(entry => available.has(entry.profileId))
    .sort((left, right) => right.updatedAt - left.updatedAt)
}
