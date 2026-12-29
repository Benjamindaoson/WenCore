import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const limit = 8 * 1024 * 1024
const utf8 = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true})

// CF_HTML offsets are byte positions relative to the original allocation.
export function parseCFHTML(bytes, text = '') {
  if (!Buffer.isBuffer(bytes) || bytes.length > limit) throw Error('Invalid clipboard size')
  const header = bytes.subarray(0,4096).toString('latin1').split('<',1)[0]
  const offsets = new Map()
  let headerEnd = 0
  for (const field of header.matchAll(/^(StartHTML|EndHTML|StartFragment|EndFragment):[ \t]*(-?\d+)[ \t]*\r?$/gm)) {
    if (offsets.has(field[1])) throw Error('Duplicate clipboard offsets')
    offsets.set(field[1], Number(field[2]))
    headerEnd = field.index + field[0].length
  }
  const [hs, he, start, end] = ['StartHTML','EndHTML','StartFragment','EndFragment'].map(key => offsets.get(key))
  const bare = hs === -1 && he === -1
  if (!(headerEnd <= start && start < end && end <= bytes.length &&
        (bare || (headerEnd <= hs && hs <= start && end <= he && he <= bytes.length)))) {
    throw Error('Invalid clipboard offsets')
  }
  const html = utf8.decode(bytes.subarray(start,end))
  if (html.includes('\0')) throw Error('Unexpected NUL')
  return {version:1,source:'clipboard',html,text,losses:text ? [] : ['plain-text-unavailable']}
}

// Call only from an explicit paste gesture. No subscriptions or cache.
export function readWindowsPaste() {
  if (process.platform !== 'win32') throw Error('Windows required')
  const data = execFileSync(fileURLToPath(new URL('./WenPaste.exe',import.meta.url)),['--paste'],
    {windowsHide:true,timeout:15000,maxBuffer:limit*2+8})
  return decodeWindowsPaste(data)
}

export function decodeWindowsPaste(data) {
  const n = data.readUInt32LE(0)
  const m = data.readUInt32LE(4)
  if (n + m + 8 !== data.length || m % 2 || n>limit || m>limit) throw Error('Invalid clipboard payload')
  let end = 8+n
  while (end < data.length && data.readUInt16LE(end)!==0) end += 2
  const text = new TextDecoder('utf-16le',{fatal:true}).decode(data.subarray(8+n,end))
  if (n) return parseCFHTML(data.subarray(8,8+n),text)
  if (!text) throw Error('No supported clipboard format')
  return {version:1,source:'clipboard',html:'',text,losses:['plain-text-only']}
}
