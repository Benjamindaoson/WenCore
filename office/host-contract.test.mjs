import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {wordHost} from './word/word-host-api.mjs'
import {docxBodyOoxml} from './word/ooxml.mjs'
import {wpsHost} from './wps/wps-host-api.mjs'

test('docxBodyOoxml extracts native OMML body from shared-engine DOCX', async () => {
  const bytes = readFileSync(join('book', 'out', 'ch02-dev-sample.docx'))
  const xml = await docxBodyOoxml(bytes)
  assert.match(xml, /^<w:wordDocument /)
  assert.match(xml, /<m:oMath/)
})

test('Office.js host maps selection OOXML/text APIs to Word.run', async () => {
  const calls = []
  const range = {
    insertOoxml: (xml, loc) => calls.push(['insertOoxml', xml, loc]),
    getOoxml: () => ({value: '<w:p>native</w:p>'}),
    load: () => {},
    text: '选区文本',
    insertText: (text, loc) => calls.push(['insertText', text, loc])
  }
  const Word = {
    InsertLocation: {replace: 'replace'},
    run: async fn => fn({document: {getSelection: () => range}, sync: async () => calls.push(['sync'])})
  }
  const host = wordHost(Word)
  await host.insertOoxml('<w:p>xml</w:p>')
  assert.equal(await host.getSelectionOoxml(), '<w:p>native</w:p>')
  assert.equal(await host.getSelectionText(), '选区文本')
  await host.insertText('插入')
  assert.equal(calls.filter(c => c[0] === 'insertOoxml').length, 1)
  assert.equal(calls.filter(c => c[0] === 'insertText').length, 1)
  assert.ok(calls.some(c => c[0] === 'sync'))
})

test('WPS host uses only verified Application object-model members', () => {
  const calls = []
  const doc = {
    Paragraphs: {Count: 2}, Tables: {Count: 1}, OMaths: {Count: 3}, InlineShapes: {Count: 1},
    Content: {InsertAfter: t => calls.push(['insertAfter', t])},
    SaveAs2: (path, fmt) => calls.push(['saveAs2', path, fmt])
  }
  doc.Tables.Item = () => {
    return {Cell: () => ({Range: {InsertAfter: t => calls.push(['cell', t])}})}
  }
  const app = {
    ActiveDocument: doc,
    Selection: {Text: 'WPS选区'},
    Documents: {Open: path => { calls.push(['open', path]); return doc }}
  }
  const host = wpsHost(app)
  host.insertText('文本')
  assert.equal(host.getSelectionText(), 'WPS选区')
  host.editFirstCell('128')
  host.saveAs('out.docx')
  assert.deepEqual(host.snapshot(), {paragraphs: 2, tables: 1, omaths: 3, inlineshapes: 1})
  host.open('out.docx')
  assert.deepEqual(calls[0], ['insertAfter', '\r文本'])
  assert.deepEqual(calls[1], ['cell', '128'])
  assert.deepEqual(calls[2], ['saveAs2', 'out.docx', 12])
  assert.deepEqual(calls[3], ['open', 'out.docx'])
})
