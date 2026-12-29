// Adapter: Kimi (kimi.com / kimi.moonshot.cn / moonshot.cn). Selectors ONLY.
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.kimi = {
  id: 'kimi',
  detect(location) {
    return /(^|\.)kimi\.com$|(^|\.)kimi\.moonshot\.cn$|(^|\.)moonshot\.cn$/.test(location.hostname)
  },
  messages(document) {
    let list = [...document.querySelectorAll('.chat-content-item')]
    if (!list.length) list = [...document.querySelectorAll('[class*="chat-content-item"],[class*="segment"] .markdown')]
    if (!list.length) list = [...document.querySelectorAll('.markdown')]
    return list
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf(el) {
    const c = el.className && String(el.className)
    if (/user/.test(c || '')) return 'user'
    if (/assistant|segment-assistant/.test(c || '')) return 'assistant'
    return ''
  }
}