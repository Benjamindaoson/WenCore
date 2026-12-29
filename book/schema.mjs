// WenDoc v1 的 ProseMirror schema —— 与 src/app.ts 第 26-38 行完全一致。
// 在 Node 侧仅用于 nodeFromJSON + check() 校验；toDOM 只在浏览器导出 bundle 中执行。
import {Schema} from 'prosemirror-model'
import {schema as basic} from 'prosemirror-schema-basic'
import {addListNodes} from 'prosemirror-schema-list'
import {tableNodes} from 'prosemirror-tables'
import katex from 'katex'

export const schema = new Schema({
  nodes: addListNodes(basic.spec.nodes, 'paragraph block*', 'block')
    .append(tableNodes({tableGroup: 'block', cellContent: 'block+', cellAttributes: {}}))
    .addToEnd('math', {
      group: 'inline', inline: true, atom: true, attrs: {latex: {}},
      parseDOM: [{tag: 'span[data-latex]', getAttrs: d => ({latex: d.getAttribute('data-latex')})}],
      toDOM(n) {
        const span = document.createElement('span')
        span.dataset.latex = n.attrs.latex
        try { katex.render(n.attrs.latex, span, {trust: false, maxExpand: 300, maxSize: 20}) }
        catch { span.textContent = n.attrs.latex; span.title = '无法渲染，双击修订' }
        return span
      }
    }),
  marks: basic.spec.marks.remove('link')
    .addToEnd('underline', {parseDOM: [{tag: 'u'}], toDOM: () => ['u', 0]})
    .addToEnd('strike', {parseDOM: [{tag: 's'}, {tag: 'del'}], toDOM: () => ['s', 0]})
    .addToEnd('sup', {parseDOM: [{tag: 'sup'}], toDOM: () => ['sup', 0]})
    .addToEnd('sub', {parseDOM: [{tag: 'sub'}], toDOM: () => ['sub', 0]})
})

// 与编辑器一致的 KaTeX 约束；throwOnError 用于构建期校验公式可渲染。
export const katexOptions = {trust: false, maxExpand: 300, maxSize: 20, output: 'htmlAndMathml', throwOnError: true}
