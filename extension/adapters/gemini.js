// Adapter: Gemini (gemini.google.com). Selectors ONLY — no conversion logic.
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.gemini = {
  id: 'gemini',
  detect(location) {
    return /(^|\.)gemini\.google\.com$/.test(location.hostname)
  },
  messages(document) {
    // Angular custom elements: user-query / model-response pairs inside chat turns.
    let list = [...document.querySelectorAll('user-query,model-response')]
    if (!list.length) list = [...document.querySelectorAll('.conversation-container > *')]
    return list
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf(el) {
    const t = el.localName
    return t === 'user-query' ? 'user' : t === 'model-response' ? 'assistant' : ''
  }
}