// Adapter: 千问 Qwen (qianwen.aliyun.com / tongyi.aliyun.com / chat.qwen.ai). Selectors ONLY.
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.qwen = {
  id: 'qwen',
  detect(location) {
    return /(^|\.)qianwen\.aliyun\.com$|(^|\.)tongyi\.aliyun\.com$|(^|\.)chat\.qwen\.ai$/.test(location.hostname)
  },
  messages(document) {
    let list = [...document.querySelectorAll('[data-testid="message"],[class*="messageItem"],[class*="chat-message"]')]
    if (!list.length) list = [...document.querySelectorAll('[class*="answerItem"],[class*="questionItem"]')]
    if (!list.length) list = [...document.querySelectorAll('.markdown-body')]
    return list
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf(el) {
    const c = String(el.className || '')
    if (/question|user/i.test(c)) return 'user'
    if (/answer|assistant|bot/i.test(c)) return 'assistant'
    return ''
  }
}