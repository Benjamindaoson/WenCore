// Adapter: ChatGPT (chatgpt.com / chat.openai.com). Selectors ONLY — no conversion logic.
// Injected as a plain object literal by chrome.scripting (functions serialized).
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.chatgpt = {
  id: 'chatgpt',
  detect(location) {
    return /(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$/.test(location.hostname)
  },
  messages(document) {
    // Modern DOM: article[data-testid^="conversation-turn-"]; each wraps one turn.
    let list = [...document.querySelectorAll('article[data-testid^="conversation-turn-"]')]
    if (!list.length) list = [...document.querySelectorAll('[data-message-author-role]')]
    return list
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf(el) {
    const r = el.getAttribute('data-message-author-role') ||
      el.querySelector('[data-message-author-role]')?.getAttribute('data-message-author-role')
    return r === 'user' || r === 'assistant' ? r : ''
  }
}