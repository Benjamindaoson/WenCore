// WenCore AI 辅助：行级 diff（自研 LCS，无第三方依赖）。
// 引擎只产出建议与 diff；是否应用由编辑器确认后作为可撤销事务执行（Team F-ai / WorkBuddy UI 契约）。

// 行级 LCS。返回操作序列：{op:'='|'-'|'+', text, aLine?, bLine?}（行号 1 起）。
// 规模护栏：行数乘积超过上限时退化为整块删+整块增，避免 O(n*m) DoS。
export function diffLines(oldText, newText, {maxCells = 4_000_000} = {}) {
 const A = oldText === '' ? [] : String(oldText).split('\n')
 const B = newText === '' ? [] : String(newText).split('\n')
 const ops = []
 if (A.length * B.length > maxCells) {
  A.forEach((text, i) => ops.push({op: '-', text, aLine: i + 1}))
  B.forEach((text, i) => ops.push({op: '+', text, bLine: i + 1}))
  return ops
 }
 // dp[i][j] = A[i:] 与 B[j:] 的 LCS 长度（Uint32 省内存）。
 const w = B.length + 1
 const dp = new Uint32Array((A.length + 1) * w)
 for (let i = A.length - 1; i >= 0; i--)
  for (let j = B.length - 1; j >= 0; j--)
   dp[i * w + j] = A[i] === B[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
 let i = 0, j = 0
 while (i < A.length && j < B.length) {
  if (A[i] === B[j]) { ops.push({op: '=', text: A[i], aLine: i + 1, bLine: j + 1}); i++; j++ }
  else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { ops.push({op: '-', text: A[i], aLine: i + 1}); i++ }
  else { ops.push({op: '+', text: B[j], bLine: j + 1}); j++ }
 }
 while (i < A.length) { ops.push({op: '-', text: A[i], aLine: i + 1}); i++ }
 while (j < B.length) { ops.push({op: '+', text: B[j], bLine: j + 1}); j++ }
 return ops
}

// 渲染为带 +/-/空格前缀的统一预览文本（供 UI 直接展示）。
export function renderDiff(ops) {
 return ops.map(o => (o.op === '=' ? ' ' : o.op) + o.text).join('\n')
}

// 自检性质：按 ops 重建旧/新文本必须逐字节一致（测试与 UI 应用前校验共用）。
export function reconstruct(ops) {
 return {
  old: ops.filter(o => o.op !== '+').map(o => o.text).join('\n'),
  neu: ops.filter(o => o.op !== '-').map(o => o.text).join('\n'),
 }
}
