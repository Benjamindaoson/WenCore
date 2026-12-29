// office/word/taskpane.js — Word 插件任务窗格 UI（Office.js 真实结构）。
// 依赖：office.js（https://appsforoffice.microsoft.com/lib/1/hosted/office.js，manifest 声明）、
// 共享引擎 bundle（WenOffice 全局，由 office/plugin-build.mjs 打包）、host.mjs（Word 宿主适配）。
// 功能：连接本机文枢 → 搜索素材 → 插入可编辑对象 → 保存选区 → 来源回溯 → 质量检查。
/* global Office, Word, WenOffice */
import {wordHost, insertWenDoc, saveSelection, insertMaterial} from './host.mjs'

const $ = id => document.getElementById(id)
const say = t => { $('status').textContent = t }
let client = null
let host = null

Office.onReady(info => {
  if (info.host !== Office.HostType.Word) { say('请在 Word 中打开本插件'); return }
  host = wordHost(Word)
  $('connected').hidden = true
  bind()
  say('Word 插件就绪。请连接本机文枢服务。')
})

function bind () {
  $('connect').onclick = async () => {
    try {
      const {origin, key} = WenOffice.parseServiceUrl($('url').value)
      const c = WenOffice.createWenAssetClient({origin, key})
      await c.listDocs()
      client = c
      $('connected').hidden = false
      $('connect').hidden = true
      say('已连接本机文枢 ' + origin)
    } catch (e) { say('连接失败：' + e.message) }
  }
  $('search').onclick = async () => {
    if (!client) return say('请先连接文枢')
    try {
      const hits = await client.searchMaterials($('q').value)
      const box = $('results')
      box.replaceChildren()
      if (!hits.length) { box.textContent = '没有匹配的素材'; return }
      for (const h of hits) {
        const row = document.createElement('div')
        row.className = 'hit'
        const label = document.createElement('span')
        label.textContent = h.title + ' — ' + (h.snippet || '')
        const btn = document.createElement('button')
        btn.textContent = '插入'
        btn.onclick = async () => {
          try {
            const r = await insertMaterial(host, client, h.id)
            showWarnings(r.warnings)
            say('已插入素材「' + r.title + '」（原生可编辑对象）')
          } catch (e) { say('插入失败：' + e.message) }
        }
        row.append(label, btn)
        box.append(row)
      }
    } catch (e) { say('搜索失败：' + e.message) }
  }
  $('save-selection').onclick = async () => {
    if (!client) return say('请先连接文枢')
    try {
      const r = await saveSelection(host, client, {title: $('sel-title').value.trim()})
      showWarnings(r.warnings, r.quality)
      say('选区已保存到文枢（v' + r.rev + '）' + (r.quality.ok ? '' : ' · 有质量问题'))
    } catch (e) { say('保存失败：' + e.message) }
  }
  $('trace').onclick = async () => {
    if (!client) return say('请先连接文枢')
    try {
      const docs = await client.listDocs()
      const box = $('results')
      box.replaceChildren()
      for (const d of docs.slice(0, 20)) {
        const doc = await client.getDoc(d.id)
        const row = document.createElement('div')
        row.className = 'hit'
        row.textContent = d.title + '\n' + WenOffice.traceText(doc)
        row.style.whiteSpace = 'pre-wrap'
        box.append(row)
      }
      if (!docs.length) box.textContent = '文枢中还没有文稿'
    } catch (e) { say('回溯失败：' + e.message) }
  }
  $('check').onclick = async () => {
    try {
      const text = await host.getSelectionText()
      const {body, warnings} = WenOffice.ingestCapture({version: 1, source: 'selection', text, html: '', losses: []})
      const quality = WenOffice.checkQuality({body, warnings, title: $('sel-title').value})
      showWarnings(warnings, quality)
      say(quality.ok ? '质量检查通过' : '存在质量问题（⛔），请查看告警')
    } catch (e) { say('检查失败：' + e.message) }
  }
}

function showWarnings (warnings, quality) {
  const lines = [...(warnings || [])]
  if (quality && quality.issues.length) lines.push('— 质量检查 —', ...quality.issues.map(i => (i.level === 'error' ? '⛔ ' : '⚠ ') + '[' + i.rule + '] ' + i.message))
  $('warnings').textContent = lines.join('\n')
  $('warn-box').hidden = !lines.length
}