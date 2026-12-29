// Adapter: DeepSeek (chat.deepseek.com). Selectors ONLY — no conversion logic.
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.deepseek = {
  id: 'deepseek',
  detect(location) {
    return /(^|\.)chat\.deepseek\.com$/.test(location.hostname)
  },
  messages(document) {
    // Hashed CSS classes drift; prefer stable structural hooks, fall back to markdown bodies.
    let list = [...document.querySelectorAll('[data-role="user"],[data-role="assistant"]')]
    if (!list.length) list = [...document.querySelectorAll('.ds-markdown')]
    return list
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf(el) {
    const r = el.getAttribute('data-role')
    return r === 'user' || r === 'assistant' ? r : ''
  }
}