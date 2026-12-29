// WenCore AI 辅助：会话回执审计（JSONL 追加）。
// 隐私边界：只记录 action/model/session/usage/字符数/时间，绝不记录正文、上下文或任何凭据。
import {appendFileSync} from 'node:fs'

export function appendReceipt(file, {action, model, session, textChars, contextChars}) {
 const receipt = {
  at: new Date().toISOString(),
  action,
  model,
  session: session?.id ?? null,
  usage: session?.usage ?? null,
  durationMs: session?.durationMs ?? null,
  textChars,
  contextChars,
 }
 appendFileSync(file, JSON.stringify(receipt) + '\n')
 return receipt
}
