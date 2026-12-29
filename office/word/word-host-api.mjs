// Pure Office.js host adapter: no DOM/editor/shared-conversion imports.
export function wordHost(Word) {
  if (!Word || typeof Word.run !== 'function') throw Error('需要 Office.js Word 全局对象')
  return {
    kind: 'word',
    async insertOoxml(ooxml) {
      return Word.run(async context => {
        const range = context.document.getSelection()
        range.insertOoxml(ooxml, Word.InsertLocation.replace)
        await context.sync()
      })
    },
    async getSelectionOoxml() {
      return Word.run(async context => {
        const range = context.document.getSelection()
        const r = range.getOoxml()
        await context.sync()
        return r.value
      })
    },
    async getSelectionText() {
      return Word.run(async context => {
        const range = context.document.getSelection()
        range.load('text')
        await context.sync()
        return range.text
      })
    },
    async insertText(text) {
      return Word.run(async context => {
        context.document.getSelection().insertText(text, Word.InsertLocation.replace)
        await context.sync()
      })
    }
  }
}
