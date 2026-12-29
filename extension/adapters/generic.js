// Adapter: generic fallback for any page. Selectors ONLY — no conversion logic.
// Required baseline (RFC R14): platform adapters enhance, generic must always work.
globalThis.WenAdapters = globalThis.WenAdapters || {}
globalThis.WenAdapters.generic = {
  id: 'generic',
  detect() { return true },
  messages(document) {
    // No chat semantics on arbitrary pages: expose main/article as one "message"
    // so 整段保存 degrades to "save the main content block", never the whole chat log.
    const main = document.querySelector('main,article,[role="main"]') || document.body
    return main ? [main] : []
  },
  messageIndexOf(el, document) {
    const list = this.messages(document)
    for (let i = 0; i < list.length; i++) if (list[i] === el || list[i].contains(el)) return i
    return null
  },
  roleOf() { return '' }
}