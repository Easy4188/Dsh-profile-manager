/** Preload-owned native Profile switcher layered above every authenticated DSH page in the one workspace window. */

import { ipcRenderer } from 'electron'
import { DESKTOP_IPC } from './ipc.ts'
import type { DesktopProfileSnapshot, DesktopProfileSummary } from './profiles.ts'

const HOST_ID = 'dsh-desktop-profile-switcher'
const chinese = navigator.language.toLowerCase().startsWith('zh')
const text = chinese
  ? {
      button: (name: string) => `环境：${name}`,
      title: '环境与对话',
      close: '关闭',
      create: '新建对话',
      hint: '新建前先选择 Profile；之后每个对话只会在它所绑定的 Profile 中恢复。',
      conversations: '已有对话',
      empty: '还没有已有对话。',
      loading: '正在读取…',
      profile: 'Profile',
      unknown: '未知错误',
      switchBlocked: '当前 Profile 仍有运行中或已排期的任务，完成后再切换。',
    }
  : {
      button: (name: string) => `Profile: ${name}`,
      title: 'Profiles & conversations',
      close: 'Close',
      create: 'New conversation',
      hint: 'Choose a Profile before creating a conversation. Each conversation reopens only in its bound Profile.',
      conversations: 'Conversations',
      empty: 'No conversations yet.',
      loading: 'Loading…',
      profile: 'Profile',
      unknown: 'Unknown error',
      switchBlocked: 'The current Profile still has running or scheduled work. Finish it before switching.',
    }

const style = `
:host { color-scheme: light dark; }
* { box-sizing: border-box; }
.ds-root { position: fixed; top: 52px; right: 16px; z-index: 2147483000; font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: CanvasText; }
.ds-toggle { border: 1px solid color-mix(in srgb, CanvasText 16%, transparent); border-radius: 999px; padding: 6px 12px; background: color-mix(in srgb, Canvas 88%, transparent); color: inherit; cursor: pointer; box-shadow: 0 2px 12px rgb(0 0 0 / 12%); backdrop-filter: blur(16px); }
.ds-toggle:hover { border-color: color-mix(in srgb, CanvasText 32%, transparent); }
.ds-panel { margin-top: 8px; width: min(360px, calc(100vw - 32px)); max-height: min(70vh, 620px); overflow: auto; padding: 14px; border-radius: 14px; border: 1px solid color-mix(in srgb, CanvasText 16%, transparent); background: color-mix(in srgb, Canvas 94%, transparent); box-shadow: 0 16px 48px rgb(0 0 0 / 22%); backdrop-filter: blur(22px); }
.ds-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.ds-title { margin: 0; font-size: 15px; font-weight: 650; }
.ds-close { border: 0; background: transparent; color: inherit; cursor: pointer; font-size: 18px; line-height: 1; padding: 2px 5px; border-radius: 6px; }
.ds-close:hover { background: color-mix(in srgb, CanvasText 10%, transparent); }
.ds-section { margin: 12px 0 5px; font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: color-mix(in srgb, CanvasText 58%, transparent); }
.ds-hint { margin: 0 0 8px; font-size: 12px; color: color-mix(in srgb, CanvasText 68%, transparent); }
.ds-profiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(105px, 1fr)); gap: 6px; }
.ds-profile { text-align: start; border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 9px; padding: 7px 8px; background: color-mix(in srgb, CanvasText 3%, transparent); color: inherit; cursor: pointer; }
.ds-profile:hover { border-color: color-mix(in srgb, CanvasText 34%, transparent); }
.ds-profile[data-active="true"] { border-color: color-mix(in srgb, AccentColor 52%, transparent); background: color-mix(in srgb, AccentColor 11%, transparent); }
.ds-profile-name { display: block; font-weight: 600; }
.ds-profile-meta { display: block; font-size: 11px; color: color-mix(in srgb, CanvasText 58%, transparent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ds-list { display: flex; flex-direction: column; gap: 4px; }
.ds-row { display: flex; flex-direction: column; align-items: stretch; gap: 2px; width: 100%; padding: 8px 9px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: inherit; text-align: start; cursor: pointer; }
.ds-row:hover { background: color-mix(in srgb, CanvasText 6%, transparent); border-color: color-mix(in srgb, CanvasText 10%, transparent); }
.ds-row-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
.ds-row-meta { display: flex; align-items: center; gap: 6px; font-size: 11px; color: color-mix(in srgb, CanvasText 58%, transparent); }
.ds-pill { display: inline-block; border-radius: 999px; padding: 1px 6px; background: color-mix(in srgb, AccentColor 14%, transparent); color: color-mix(in srgb, CanvasText 85%, transparent); font-size: 10px; font-weight: 600; }
.ds-empty { padding: 6px 0; font-size: 12px; color: color-mix(in srgb, CanvasText 58%, transparent); }
.ds-error { margin: 9px 0 0; padding: 8px 9px; border-radius: 8px; background: color-mix(in srgb, #c23b3b 14%, transparent); color: #c23b3b; font-size: 12px; }
.ds-busy { opacity: .55; pointer-events: none; }
`

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  value?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className !== undefined) node.className = className
  if (value !== undefined) node.textContent = value
  return node
}

/**
 * Install the Profile switcher once. It lives in the preload world in a shadow root; product page scripts get no new bridge.
 */
export function installDesktopProfileSwitcher(): void {
  if (document.getElementById(HOST_ID) !== null) return
  if (document.body === null) return
  const host = element('div')
  host.id = HOST_ID
  host.style.position = 'fixed'
  host.style.top = '0'
  host.style.right = '0'
  host.style.zIndex = '2147483000'
  const shadow = host.attachShadow({ mode: 'open' })
  const styleElement = element('style')
  styleElement.textContent = style
  shadow.append(styleElement)
  document.body.append(host)

  let snapshot: DesktopProfileSnapshot | undefined
  let open = false
  let busy = false
  let error: string | undefined

  const profileName = (profileId: string): string => snapshot?.profiles.find(profile => profile.id === profileId)?.name ?? profileId

  const run = async (operation: () => Promise<DesktopProfileSnapshot | void>): Promise<void> => {
    busy = true
    error = undefined
    render()
    try {
      const next = await operation()
      if (next !== undefined) snapshot = next
    } catch (failure: unknown) {
      const message = failure instanceof Error ? failure.message : String(failure)
      error = message.includes('running or scheduled work') ? text.switchBlocked : message
    } finally {
      busy = false
      render()
    }
  }

  const newConversation = (profile: DesktopProfileSummary): void => {
    void run(async () => ipcRenderer.invoke(DESKTOP_IPC.profilesNewConversation, profile.id) as Promise<DesktopProfileSnapshot>)
  }
  const openConversation = (profileId: string, sessionId: string): void => {
    void run(async () => ipcRenderer.invoke(DESKTOP_IPC.profilesOpenConversation, profileId, sessionId) as Promise<DesktopProfileSnapshot>)
  }

  function render(): void {
    const stale = shadow.querySelector('.ds-root')
    stale?.remove()
    const root = element('div', `ds-root${busy ? ' ds-busy' : ''}`)
    const activeName = snapshot === undefined ? '…' : profileName(snapshot.activeProfileId)
    const toggle = element('button', 'ds-toggle', text.button(activeName))
    toggle.type = 'button'
    toggle.setAttribute('aria-expanded', String(open))
    toggle.append(' ▾')
    toggle.addEventListener('click', () => {
      open = !open
      render()
      if (open) void run(async () => ipcRenderer.invoke(DESKTOP_IPC.profilesSnapshot) as Promise<DesktopProfileSnapshot>)
    })
    root.append(toggle)
    if (open) {
      const panel = element('section', 'ds-panel')
      panel.setAttribute('aria-label', text.title)
      const head = element('div', 'ds-head')
      head.append(element('h2', 'ds-title', text.title))
      const close = element('button', 'ds-close', '×')
      close.type = 'button'
      close.title = text.close
      close.setAttribute('aria-label', text.close)
      close.addEventListener('click', () => { open = false; render() })
      head.append(close)
      panel.append(head)

      panel.append(element('div', 'ds-section', text.create))
      panel.append(element('p', 'ds-hint', text.hint))
      const profiles = element('div', 'ds-profiles')
      for (const profile of snapshot?.profiles ?? []) {
        const button = element('button', 'ds-profile')
        button.type = 'button'
        button.dataset.active = String(profile.id === snapshot?.activeProfileId)
        button.title = profile.description ?? profile.name
        button.append(element('span', 'ds-profile-name', profile.name))
        button.append(element('span', 'ds-profile-meta', profile.id === snapshot?.activeProfileId ? text.button(profile.name) : text.profile))
        button.addEventListener('click', () => { newConversation(profile) })
        profiles.append(button)
      }
      panel.append(profiles)

      panel.append(element('div', 'ds-section', text.conversations))
      if (snapshot === undefined) {
        panel.append(element('div', 'ds-empty', text.loading))
      } else if (snapshot.conversations.length === 0) {
        panel.append(element('div', 'ds-empty', text.empty))
      } else {
        const list = element('div', 'ds-list')
        for (const conversation of snapshot.conversations) {
          const row = element('button', 'ds-row')
          row.type = 'button'
          row.append(element('span', 'ds-row-title', conversation.title))
          const meta = element('span', 'ds-row-meta')
          meta.append(element('span', 'ds-pill', profileName(conversation.profileId)))
          meta.append(element('span', '', new Date(conversation.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })))
          if (conversation.running) meta.append(element('span', 'ds-pill', '●'))
          row.append(meta)
          row.addEventListener('click', () => { openConversation(conversation.profileId, conversation.sessionId) })
          list.append(row)
        }
        panel.append(list)
      }
      if (error !== undefined) panel.append(element('p', 'ds-error', error))
      root.append(panel)
    }
    shadow.append(root)
  }

  ipcRenderer.on(DESKTOP_IPC.profilesChanged, (_event, next: DesktopProfileSnapshot) => {
    snapshot = next
    render()
  })
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && open) { open = false; render() }
  })
  render()
  void ipcRenderer.invoke(DESKTOP_IPC.profilesSnapshot).then((next: DesktopProfileSnapshot) => {
    snapshot = next
    render()
  }).catch((_error: unknown) => {
    // The first failed read leaves the switcher closed to retries through its toggle.
  })
}
