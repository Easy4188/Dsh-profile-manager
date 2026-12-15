# Desktop Profiles and conversations

Desktop keeps a conversation bound to a native DeepSeek Harness Profile. A Profile owns its plugin composition; its conversations live in a data root used by no other Profile. Switching conversations therefore restores the Profile that owns them instead of applying a window-level Profile selection.

## Native Profile definitions

The plugin set comes only from the native profile in `$DSH_HOME/profiles/<id>`: its `package.json`, `cordis.patch.yml`, lockfile, and installed packages. Desktop does not duplicate plugin lists. `$DSH_HOME/desktop-profiles.json` is optional display metadata:

```json
{
  "version": 1,
  "defaultProfile": "work",
  "profiles": [
    { "id": "work", "name": "Work", "description": "Work projects, mail, and calendar" },
    { "id": "coding", "name": "Coding", "description": "Code and GitHub" }
  ]
}
```

Desktop lists entries in that order, then adds any other native profile that already includes `@deepseek-ai/dsh-desktop-host`. The reserved `desktop` Profile is always available. Selecting a metadata entry whose native directory does not exist yet initializes that directory with Desktop's normal native profile scaffold when its Host first starts. Desktop validates ids and rejects symlinked or path-escaping Profile directories.

Every Profile is initialized and updated separately by the native profile machinery. Installing, removing, or configuring a plugin in `work` changes only `profiles/work`; conversations bound to another Profile continue to load their own composition. The binding names the Profile, not an immutable revision: editing a Profile's plugins changes what its conversations use after that Profile's Host restarts.

## Conversation data roots

The reserved `desktop` Profile keeps its existing roots so upgrading preserves current conversations:

- sessions: `$DSH_HOME/sessions`
- profile storage (workspaces, session projection cache, Profile-local state): `$DSH_HOME/storages`

Every other Profile uses a private root:

- sessions: `$DSH_HOME/profile-data/<profileId>/sessions`
- profile storage: `$DSH_HOME/profile-data/<profileId>/storages`

Each Host receives its Profile identity and these roots as `DSH_DESKTOP_PROFILE_ID`, `DSH_DESKTOP_SESSION_ROOT`, and `DSH_DESKTOP_STORAGE_ROOT`. The base composition uses the supplied roots for session persistence and storage; credentials, model-provider settings, and the rest of the user-level Harness home remain shared. User-level credentials and settings are therefore not a security boundary between Profiles.

Because each Host sees only its own session and storage roots, a session created by a Profile Host cannot be listed, opened, forked, or written through another Profile Host. Fork and subagent creation stay in the owner Host and inherit its Profile naturally.

## Creating and switching conversations

The Desktop-owned **Profile** switcher sits above the authenticated workspace page and is implemented in the preload layer inside a shadow root; the product page receives no new JavaScript bridge. **New conversation** first asks for a Profile, starts that Profile's Host, and opens a fresh native conversation in its own data root. **Conversations** lists non-blank, top-level conversations from every Profile with a Profile badge. Selecting one starts its owning Host and opens the exact session in the same window.

Desktop records the chosen Profile and a derived conversation cache in `$DSH_HOME/desktop-profile-state.json`. Native Profile session storage remains authoritative; the cache can be rebuilt from Host session lists and is omitted when it is unreadable. A one-shot `desktopSession` or `desktopNew` URL intent is consumed by the Web workspace navigation code on startup.

Only one Profile Host runs at a time. Switching Profiles stops the current Host after its native quit inspection reports no running or scheduled work; switching to a different conversation in the same Profile does not restart the Host. Conversations in other Profiles therefore do not continue working in the background. This deliberately keeps the existing single-Host quit, update-lock, shared-texture, authentication, and account-window lifecycle authoritative while making Profile isolation and restoration real.

## Localization and native UI

Profile names and descriptions come from user metadata and native manifests. The switcher uses Chinese copy for Chinese browser locales and English copy otherwise. It sits outside the Web client's React tree and is not replaced by profile-specific client plugins.
