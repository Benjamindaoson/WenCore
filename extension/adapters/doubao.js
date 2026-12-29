// Adapter: 豆包 Doubao (doubao.com). Selectors ONLY — no conversion logic.
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.doubao = {
  id: 'doubao',
  detect(location) {
    return /(^|\.)doubao\.com$/.test(location.hostname)
  },
  messages(document) {
    let list = [...document.querySelectorAll('[data-testid="message"],[data-testid$="-message"],[data-testid*="message-content"]')]
    if (!list.length) list = [...document.querySelectorAll('[class*="message-content"],[class*="suggest-message"]')]
    if (!list.length) list = [...document.querySelectorAll('[class*="markdown"]')]
    return list
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf(el) {
    const c = String(el.className || '') + ' ' + String(el.getAttribute('data-testid') || '')
    if (/send|user|question/i.test(c)) return 'user'
    if (/receive|assistant|answer|bot/i.test(c)) return 'assistant'
    return ''
  }
}
