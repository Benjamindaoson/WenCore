// office/wps/taskpane.js — WPS 加载项任务窗格（复用共享业务逻辑，与 Word 插件同一 WenAsset 客户端）。
// WPS 加载项规范：ribbon.xml 声明按钮 → OnAction 回调；页面经全局 `wps` 访问 Application。
// 本文件在真实 WPS 中由加载项容器加载；契约测试以 mock wps 注入（host.test）。
/* global wps, WenOffice */
import {wpsHost, saveSelectionWps, insertMaterialWps} from './host.mjs'

const $ = id => document.getElementById(id)
const say = t => { $('status').textContent = t }
let client = null
let host = null

// WPS 加载项就绪回调（ribbon.xml / config 声明 onload 时调用）。
window.onWpsReady = function () {
  try {
    host = wpsHost(wps.Application)
    say('WPS 插件就绪。请连接本机文枢服务。')
  } catch (e) { say('WPS 宿主不可用：' + e.message) }
  bind()
}
// 浏览器直接打开（无 wps 全局）时给出明确提示，不静默失败。
if (typeof wps === 'undefined') {
  document.addEventListener('DOMContentLoaded', () => say('未检测到 WPS 宿主（请在 WPS 加载项中打开）'))
} else {
  document.addEventListener('DOMContentLoaded', window.onWpsReady)
}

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
    if (!client || !host) return say('请先连接文枢并在 WPS 中打开文档')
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
            const r = await insertMaterialWps(host, client, h.id)
            showWarnings(r.warnings)
            say('已插入素材「' + r.title + '」')
          } catch (e) { say('插入失败：' + e.message) }
        }
        row.append(label, btn)
        box.append(row)
      }
    } catch (e) { say('搜索失败：' + e.message) }
  }
  $('save-selection').onclick = async () => {
    if (!client || !host) return say('请先连接文枢')
    try {
      const r = await saveSelectionWps(host, client, {title: $('sel-title').value.trim()})
      showWarnings(r.warnings, r.quality)
      say('选区已保存到文枢（v' + r.rev + '）')
    } catch (e) { say('保存失败：' + e.message) }
  }
  $('snapshot').onclick = () => {
    if (!host) return say('WPS 宿主不可用')
    try {
      const s = host.snapshot()
      $('results').textContent = '段落 ' + s.paragraphs + ' · 表格 ' + s.tables + ' · 原生公式 ' + s.omaths + ' · 图片 ' + s.inlineshapes
    } catch (e) { say('读取失败：' + e.message) }
  }
  $('check').onclick = () => {
    if (!host) return say('WPS 宿主不可用')
    try {
      const text = host.getSelectionText()
      const {body, warnings} = WenOffice.ingestCapture({version: 1, source: 'selection', text, html: '', losses: []})
      const quality = WenOffice.checkQuality({body, warnings, title: $('sel-title').value})
      showWarnings(warnings, quality)
      say(quality.ok ? '质量检查通过' : '存在质量问题（⛔）')
    } catch (e) { say('检查失败：' + e.message) }
  }
}

function showWarnings (warnings, quality) {
  const lines = [...(warnings || [])]
  if (quality && quality.issues.length) lines.push('— 质量检查 —', ...quality.issues.map(i => (i.level === 'error' ? '⛔ ' : '⚠ ') + '[' + i.rule + '] ' + i.message))
  $('warnings').textContent = lines.join('\n')
  $('warn-box').hidden = !lines.length
}