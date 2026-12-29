// 文枢 WenCore · 统一图标库（内联 SVG，lucide 风格 24×24 stroke=2，零外部依赖，CSP 安全）
// 路径数据参考 lucide（ISC License, https://lucide.dev）——见 THIRD_PARTY_NOTICES。
const P:Record<string,string>={
 home:'<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/>',
 layers:'<path d="m12 2 9 5-9 5-9-5 9-5"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
 pen:'<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
 board:'<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
 'book-open':'<path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/>',
 export:'<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
 settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55h.09a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z"/>',
 search:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
 bookmark:'<path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
 message:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
 highlighter:'<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',
 folder:'<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9L9.2 3.9A2 2 0 0 0 7.5 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
 dots:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
 grip:'<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
 chevron:'<path d="m9 18 6-6-6-6"/>',
 check:'<path d="M20 6 9 17l-5-5"/>',
 file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
 code:'<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
 image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
 link:'<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
 sigma:'<path d="M18 7V4H6l6 8-6 8h12v-3"/>',
 undo:'<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
 redo:'<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 15-6.7L21 13"/>',
 eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
 x:'<path d="M18 6 6 18M6 6l12 12"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
 book:'<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
 trash:'<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
 tag:'<path d="M12 2H2v10l9.3 9.3a2 2 0 0 0 2.8 0l7.2-7.2a2 2 0 0 0 0-2.8Z"/><circle cx="7" cy="7" r="1"/>',
 quote:'<path d="M3 21c3 0 7-1 7-8V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3"/><path d="M14 21c3 0 7-1 7-8V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3"/>',
 sparkles:'<path d="m12 3 1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3Z"/>',
 terminal:'<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
 star:'<path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.1-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/>',
 print:'<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
 speaker:'<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9.4 9.4 0 0 1 0 13"/>',
 'align-left':'<path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h14"/>',
 'align-center':'<path d="M4 6h16"/><path d="M7 12h10"/><path d="M5 18h14"/>',
 'align-right':'<path d="M4 6h16"/><path d="M10 12h10"/><path d="M6 18h14"/>',
 'align-justify':'<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
 'indent-inc':'<path d="M4 6h16"/><path d="M12 12h8"/><path d="M12 18h8"/><path d="m4 10 4 2-4 2z"/>',
 'indent-dec':'<path d="M4 6h16"/><path d="M12 12h8"/><path d="M12 18h8"/><path d="m8 10-4 2 4 2z"/>',
 brush:'<path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/>',
 eraser:'<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
 'arrow-up':'<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
 'arrow-down':'<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
 move:'<path d="M5 9h11l-3-3"/><path d="M19 15H8l3 3"/><path d="M16 9l3-3-3-3" opacity="0"/><path d="m16 6 3 3-3 3"/><path d="m8 12-3 3 3 3"/>',
 split:'<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/>',
 merge:'<path d="m8 6 4-4 4 4"/><path d="M12 2v10.3a4 4 0 0 1-1.172 2.872L4 22"/><path d="m20 22-5-5"/>',
 list:'<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
 'layout-grid':'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
 'file-text':'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
 'page-width':'<path d="M3 5v14"/><path d="M21 5v14"/><path d="M7 12h10"/><path d="m10 9-3 3 3 3"/><path d="m14 9 3 3-3 3"/>',
 'single-page':'<rect x="6" y="3" width="12" height="18" rx="1"/>',
 'double-page':'<rect x="2.5" y="4" width="8.5" height="16" rx="1"/><rect x="13" y="4" width="8.5" height="16" rx="1"/>',
 globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18"/>',
}
export function icon(name:string,size=18):string{
 const body=P[name]||P.file
 return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+body+'</svg>'
}
export function hydrateIcons(root:ParentNode=document){
 root.querySelectorAll('[data-icon]').forEach(n=>{
  const el=n as HTMLElement
  if(el.firstElementChild)return
  el.innerHTML=icon(el.dataset.icon||'file',Number(el.dataset.size)||18)
 })
}
// 来源徽标（跨模型素材卡）：平台 → 品牌图形 + 品牌色（仅徽标小面积用色，不破坏统一色板）
// 品牌图形为内联 SVG（OpenAI 结环 / Gemini 四芒星 / Claude 星芒 / 终端 / 鲸形），零外部依赖。
const BRAND:Record<string,string>={
 chatgpt:'<path d="M12 3.2a4.1 4.1 0 0 1 3.6 2.1 4.1 4.1 0 0 1 3 5 4.1 4.1 0 0 1-1.1 5.6 4.1 4.1 0 0 1-4.4 3.6 4.1 4.1 0 0 1-5.1.6 4.1 4.1 0 0 1-4.6-2.4 4.1 4.1 0 0 1-1-5.7 4.1 4.1 0 0 1 1.6-5.3A4.1 4.1 0 0 1 8.5 3.6 4.1 4.1 0 0 1 12 3.2z" fill="none"/><path d="M8.6 8.2 12 6.3l3.4 1.9v3.9L12 14l-3.4-1.9z" fill="none"/><path d="M12 6.3v3.8l3.4 2M12 10.1l-3.4 2M12 14v3.6" fill="none"/>',
 gemini:'<path d="M12 2.5C12.6 7.6 16.4 11.4 21.5 12 16.4 12.6 12.6 16.4 12 21.5 11.4 16.4 7.6 12.6 2.5 12 7.6 11.4 11.4 7.6 12 2.5z" fill="currentColor" stroke="none"/>',
 claude:'<path d="M12 3v5.2M12 15.8V21M3 12h5.2M15.8 12H21M5.6 5.6l3.7 3.7M14.7 14.7l3.7 3.7M18.4 5.6l-3.7 3.7M9.3 14.7l-3.7 3.7"/>',
 deepseek:'<path d="M3 13c3-5.5 8-8 13-7.5 2 .2 4 1.2 5 2.5-1.4.4-2.6 1.2-3.3 2.3.9 2.9-.4 6.2-3.2 7.7-3.4 1.9-7.8.7-9.7-2.7L3 13z" fill="currentColor" stroke="none"/><circle cx="15.4" cy="8.6" r=".9" fill="#fff" stroke="none"/>',
}
export const SOURCE_META:Record<string,{icon:string,color:string,label:string}>={
 chatgpt:{icon:'sparkles',color:'#10A37F',label:'ChatGPT'},
 gemini:{icon:'sparkles',color:'#4285F4',label:'Gemini'},
 codex:{icon:'terminal',color:'#3B4252',label:'Codex'},
 claude:{icon:'sparkles',color:'#D97757',label:'Claude'},
 deepseek:{icon:'sparkles',color:'#4D6BFE',label:'DeepSeek'},
 capture:{icon:'layers',color:'#0A5226',label:'捕获'},
 manual:{icon:'pen',color:'#6B7268',label:'手工'},
 reading:{icon:'book-open',color:'#0A5226',label:'阅读摘录'},
}
export function sourceBadge(platform:string):string{
 const p=String(platform).toLowerCase()
 const m=SOURCE_META[p]||{icon:'file',color:'#6B7268',label:platform||'未知来源'}
 const body=BRAND[p]||P[m.icon]||P.file
 const svg='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+body+'</svg>'
 return '<span class="src-badge" style="--src:'+m.color+'">'+svg+'<span>'+escapeHtml(m.label)+'</span></span>'
}
export function escapeHtml(s:string):string{
 return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
}