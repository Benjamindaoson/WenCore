// Adapter: Claude (claude.ai). Selectors ONLY — no conversion logic.
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.claude = {
  id: 'claude',
  detect(location) {
    return /(^|\.)claude\.ai$/.test(location.hostname)
  },
  messages(document) {
    let list = [...document.querySelectorAll('[data-testid="user-message"],[data-testid="assistant-message"]')]
    if (!list.length) list = [...document.querySelectorAll('.font-user-message,.font-claude-message')]
    if (!list.length) list = [...document.querySelectorAll('[data-is-streaming]')]
    return list
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf(el) {
    const t = el.getAttribute('data-testid') || ''
    if (/user/.test(t) || /font-user-message/.test(String(el.className || ''))) return 'user'
    if (/assistant/.test(t) || /font-claude-message/.test(String(el.className || ''))) return 'assistant'
    return ''
  }
}