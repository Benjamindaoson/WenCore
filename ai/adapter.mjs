// WenCore（文枢）可选 AI 辅助适配器（Team F-ai，goal 四.6）。
// 核心软件完全离线；本适配器是可选增强，双重主动授权（请求 consent:true + 环境 WEN_AI_AUTHORIZED=1）后才可用。
// 通道：WorkBuddy 官方 CLI → custom-local:qwen/qwen4-max（已授权资源）。凭据由 WorkBuddy 设施在运行时自行读取，
// 本代码不读取、不传递、不落盘任何密钥。严禁 Codex。
import {spawn} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {diffLines, renderDiff} from './diff.mjs'
import {appendReceipt} from './audit.mjs'

export const ACTIONS = ['polish', 'explain', 'rewrite', 'summarize', 'organize', 'suggest']
export const MODEL = 'custom-local:qwen/qwen4-max'
const MAX_TEXT = 20000, MAX_CONTEXT = 8000

const TASKS = {
 polish: '润色下面的文本：修正错别字、标点与语病，使表达更通顺自然，保持原意、人称与篇幅基本不变。只输出润色后的文本本身，不要解释，不要引号或代码块围栏。',
 explain: '解释下面的文本：说明其含义、要点与可能的背景，用简洁的中文分条输出。这是说明性回答，不是对原文的替换。',
 rewrite: '按用户给出的要求改写下面的文本，保持事实与核心信息不变。只输出改写后的文本本身，不要解释，不要引号或代码块围栏。',
 summarize: '为下面的文本写一段简洁摘要，抓住核心信息，不添加原文没有的事实。只输出摘要本身。',
 organize: '整理下面文本的结构：合理分段、必要时使用列表或小标题，使层次清晰；不得增删实质内容。只输出整理后的文本本身，不要解释，不要代码块围栏。',
 suggest: '针对下面的文本提出具体写作建议（结构、论证、表达等），分条列出。这是建议性回答，不是对原文的替换。',
}

export function buildPrompt({action, text, context}) {
 let p = '你是文枢（WenCore）写作软件的可选 AI 辅助引擎。' + TASKS[action] + '\n\n【用户选定的文本】\n' + text
 if (context) p += '\n\n【用户提供的上下文/要求】\n' + context
 return p
}

// 解析 CLI 的 --output-format json 输出：消息数组，取末尾 type==='result' 项。
export function parseCliOutput(stdout) {
 let items
 try { items = JSON.parse(stdout) } catch {
  // 容错：逐行 JSONL 兜底。
  items = stdout.split('\n').map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
 }
 if (!Array.isArray(items)) items = [items]
 const result = items.filter(x => x && x.type === 'result').pop()
 if (!result) throw Error('AI 返回无法解析：缺少 result')
 if (result.is_error || result.subtype !== 'success') throw Error('AI 调用失败：' + (result.subtype || 'unknown'))
 if (typeof result.result !== 'string' || !result.result.trim()) throw Error('AI 返回为空')
 return result
}

function cliPaths(env) {
 const node = join(env.USERPROFILE, '.workbuddy', 'binaries', 'node', 'versions', '22.23.4-6', 'node.exe')
 const cli = join(env.LOCALAPPDATA, 'Programs', 'WorkBuddy', 'versions', '5.13.2', 'resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy')
 return {node, cli}
}

// 真实调用：在隔离空目录中运行 CLI（避免 CLI 自动带入仓库规则/记忆/整库内容），--tools "" 禁工具，--max-turns 1。
function runCli(prompt, {timeoutMs = 120000, env = process.env} = {}) {
 const {node, cli} = cliPaths(env)
 const cwd = mkdtempSync(join(tmpdir(), 'wencore-ai-'))
 return new Promise((resolve, reject) => {
  const child = spawn(node, [cli, '-p', '--output-format', 'json', '--model', MODEL, '--tools', '', '--max-turns', '1', prompt], {
   cwd,
   env: {...env, CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1', HTTPS_PROXY: 'http://127.0.0.1:7890', HTTP_PROXY: 'http://127.0.0.1:7890'},
   stdio: ['ignore', 'pipe', 'pipe'],
   windowsHide: true,
  })
  let out = '', errLen = 0, done = false
  const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { rmSync(cwd, {recursive: true, force: true}) } catch {}; fn(v) }
  const timer = setTimeout(() => { try { child.kill() } catch {}; finish(reject, Error('AI 调用超时')) }, timeoutMs)
  child.stdout.on('data', b => { out += b })
  // stderr 只计长度不回显：避免把设施侧可能的敏感诊断带入错误/日志。
  child.stderr.on('data', b => { errLen += b.length })
  child.on('error', e => finish(reject, Error('AI 通道不可用：' + e.code)))
  child.on('close', code => {
   if (code !== 0) return finish(reject, Error('AI 通道退出码 ' + code + (errLen ? '（stderr ' + errLen + 'B，未回显）' : '')))
   try { finish(resolve, parseCliOutput(out)) } catch (e) { finish(reject, e) }
  })
 })
}

// suggest({action,text,context}) → {suggestion,diff,model,session}
// 建议不直接改文档：UI（WorkBuddy 域）预览 diff，用户确认后由编辑器作为可撤销事务应用。
// opts.run 可注入（测试替身）；opts.auditFile 提供时追加会话回执（仅 session/usage，无正文）。
export async function suggest({action, text, context} = {}, opts = {}) {
 const env = opts.env ?? process.env
 if (env.WEN_AI_AUTHORIZED !== '1') throw Error('AI 辅助未授权（需 WEN_AI_AUTHORIZED=1 且用户主动同意）')
 if (!ACTIONS.includes(action)) throw Error('未知 AI 动作：' + action)
 if (typeof text !== 'string' || !text.trim()) throw Error('AI 辅助需要非空选定文本')
 if (text.length > MAX_TEXT) throw Error('选定文本过长（上限 ' + MAX_TEXT + ' 字符）')
 if (context != null && (typeof context !== 'string' || context.length > MAX_CONTEXT)) throw Error('上下文无效或过长（上限 ' + MAX_CONTEXT + ' 字符）')
 const run = opts.run ?? runCli
 const result = await run(buildPrompt({action, text, context: context || ''}), opts)
 const suggestion = String(result.result).trim()
 const ops = diffLines(text, suggestion)
 const session = {
  id: result.session_id ?? null,
  usage: result.usage ?? null,
  durationMs: result.duration_ms ?? null,
  at: new Date().toISOString(),
 }
 const out = {suggestion, diff: {ops, unified: renderDiff(ops)}, model: MODEL, session}
 if (opts.auditFile) { try { appendReceipt(opts.auditFile, {action, model: MODEL, session, textChars: text.length, contextChars: (context || '').length}) } catch {} }
 return out
}
