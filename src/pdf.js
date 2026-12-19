/**
 * Pull the text out of a PDF, with no dependency and no shelling out.
 *
 * A PDF is a bag of objects; text lives in content streams as `Tj`/`TJ`
 * operators, and Chinese text is usually written with an embedded font whose
 * glyph ids only make sense through the font's own `/ToUnicode` table. This
 * module reads those tables and decodes the strings, which covers ordinary
 * text PDFs (quotes, invoices, contracts). A scanned PDF has no text at all
 * and says so instead of returning noise.
 */

import { inflateSync, inflateRawSync } from 'node:zlib'

const MAX_CHARS = 12000
const MAX_STREAM = 8 * 1024 * 1024

/** Byte-preserving view: every character is exactly one byte. */
const asBytes = buffer => buffer.toString('latin1')

// PDF FlateDecode is zlib-wrapped; a few producers write raw deflate instead.
function inflate(buffer) {
  try { return inflateSync(buffer, { maxOutputLength: MAX_STREAM }) } catch { /* try raw */ }
  try { return inflateRawSync(buffer, { maxOutputLength: MAX_STREAM }) } catch { return null }
}

function findObjects(text) {
  const objects = new Map()
  const re = /(\d+)\s+(\d+)\s+obj\b/g
  let match
  while ((match = re.exec(text)) !== null) {
    const start = match.index + match[0].length
    const end = text.indexOf('endobj', start)
    if (end < 0) break
    objects.set(Number(match[1]), text.slice(start, end))
  }
  return objects
}

function streamOf(body) {
  const at = body.indexOf('stream')
  if (at < 0) return null
  const dict = body.slice(0, at)
  let start = at + 'stream'.length
  if (body[start] === '\r') start++
  if (body[start] === '\n') start++
  const end = body.lastIndexOf('endstream')
  if (end <= start) return null
  const raw = Buffer.from(body.slice(start, end), 'latin1')
  return { dict, raw }
}

function decodeEntries(objects) {
  const cmaps = new Map()      // font object number -> Map(code -> string)
  const plain = new Map()      // merged fallback
  const streams = []

  for (const [number, body] of objects) {
    const stream = streamOf(body)
    if (!stream) continue
    const flate = /\/Filter\s*\/FlateDecode/.test(stream.dict)
    const data = flate ? inflate(stream.raw) : stream.raw
    if (!data) continue
    const text = asBytes(data)
    if (text.includes('beginbfchar') || text.includes('beginbfrange')) {
      const map = parseCMap(text)
      cmaps.set(number, map)
      for (const [code, value] of map) if (!plain.has(code)) plain.set(code, value)
      continue
    }
    if (/\bBT\b/.test(text) && /\bET\b/.test(text)) streams.push({ number, dict: stream.dict, text })
  }

  // Font resource names (/F1) -> the CMap of the font they point at.
  const fontNames = new Map()
  for (const body of objects.values()) {
    const fontDict = /\/Font\s*<<([\s\S]{0,4000}?)>>/.exec(body)
    if (!fontDict) continue
    for (const entry of fontDict[1].matchAll(/\/([A-Za-z0-9]+)\s+(\d+)\s+\d+\s+R/g)) {
      fontNames.set(entry[1], Number(entry[2]))
    }
  }
  return { cmaps, plain, streams, fontNames }
}

function unicodeFromHex(hex) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '')
  if (!clean) return ''
  const bytes = clean.match(/../g) ?? []
  const units = []
  for (let i = 0; i < bytes.length; i += 2) units.push(parseInt(bytes.slice(i, i + 2).join(''), 16))
  return String.fromCharCode(...units)
}

function parseCMap(text) {
  const map = new Map()
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(pair[1].toUpperCase(), unicodeFromHex(pair[2]))
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([\s\S]*?)\])/g)) {
      const from = parseInt(range[1], 16)
      const to = parseInt(range[2], 16)
      const width = range[1].length
      if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > 65535) continue
      if (range[3]) {
        const base = unicodeFromHex(range[3])
        const baseCode = base.codePointAt(0) ?? 0
        for (let code = from; code <= to; code++) {
          map.set(code.toString(16).toUpperCase().padStart(width, '0'), String.fromCodePoint(baseCode + (code - from)))
        }
      } else if (range[4]) {
        const list = [...range[4].matchAll(/<([0-9a-fA-F]+)>/g)].map(m => unicodeFromHex(m[1]))
        let index = 0
        for (let code = from; code <= to && index < list.length; code++, index++) {
          map.set(code.toString(16).toUpperCase().padStart(width, '0'), list[index])
        }
      }
    }
  }
  return map
}

function decodeLiteral(raw) {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch !== '\\') { out += ch; continue }
    const next = raw[++i]
    if (next === undefined) break
    if (next === 'n') out += '\n'
    else if (next === 'r') out += '\r'
    else if (next === 't') out += '\t'
    else if (next === 'b') out += '\b'
    else if (next === 'f') out += '\f'
    else if (next === '\n') continue
    else if (next === '\r') { if (raw[i + 1] === '\n') i++; continue }
    else if (/[0-7]/.test(next)) {
      let oct = next
      while (oct.length < 3 && /[0-7]/.test(raw[i + 1] ?? '')) oct += raw[++i]
      out += String.fromCharCode(parseInt(oct, 8))
    } else out += next
  }
  return out
}

/** Split a content stream into PDF tokens: strings, hex strings, names, numbers, operators. */
export function tokenizeContent(content) {
  const tokens = []
  let i = 0
  while (i < content.length) {
    const ch = content[i]
    if (ch === '%') { while (i < content.length && content[i] !== '\n' && content[i] !== '\r') i++; continue }
    if (/\s/.test(ch)) { i++; continue }
    if (ch === '(') {
      let depth = 1
      let j = i + 1
      while (j < content.length && depth > 0) {
        if (content[j] === '\\') j += 2
        else { if (content[j] === '(') depth++; else if (content[j] === ')') depth--; j++ }
      }
      tokens.push({ type: 'str', value: content.slice(i + 1, Math.max(i + 1, j - 1)) })
      i = j
      continue
    }
    if (ch === '<' && content[i + 1] !== '<') {
      const end = content.indexOf('>', i)
      if (end < 0) break
      tokens.push({ type: 'hex', value: content.slice(i + 1, end) })
      i = end + 1
      continue
    }
    if (ch === '<' && content[i + 1] === '<') { i += 2; continue }
    if (ch === '>' && content[i + 1] === '>') { i += 2; continue }
    if (ch === '[' || ch === ']') { tokens.push({ type: ch }); i++; continue }
    if (ch === '/') {
      let j = i + 1
      while (j < content.length && !/[\s/<>[\]()%]/.test(content[j])) j++
      tokens.push({ type: 'name', value: content.slice(i + 1, j) })
      i = j
      continue
    }
    let j = i
    while (j < content.length && !/[\s/<>[\]()%]/.test(content[j])) j++
    const word = content.slice(i, j)
    if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(word)) tokens.push({ type: 'num', value: Number(word) })
    else tokens.push({ type: 'op', value: word })
    i = j > i ? j : i + 1
  }
  return tokens
}

/**
 * Turn one content stream into text.
 *
 * Runs are collected with their baseline Y so a line can be rebuilt instead of
 * being broken at every positioning operator — many generators emit one run per
 * glyph, and naive joining turns a sentence into a column of characters.
 */
export function textFromContent(content, { cmaps, plain, fontNames }) {
  const tokens = tokenizeContent(content)
  const runs = []
  let operands = []
  let font = null
  let y = 0

  const decodeHexString = hex => {
    const clean = hex.replace(/[^0-9a-fA-F]/g, '')
    if (!clean) return ''
    const map = (font != null ? cmaps.get(font) : null) ?? plain
    for (const size of [4, 2]) {
      if (clean.length % size !== 0) continue
      let hits = 0
      let out = ''
      for (let i = 0; i < clean.length; i += size) {
        const code = clean.slice(i, i + size).toUpperCase()
        const value = map.get(code)
        if (value === undefined) { out += '\uFFFD' } else { out += value; hits++ }
      }
      if (hits) return out
    }
    return unicodeFromHex(clean)
  }
  const show = text => { if (text) runs.push({ y, text }) }

  for (const token of tokens) {
    if (token.type !== 'op') { operands.push(token); continue }
    const op = token.value
    if (op === 'Tf' && operands.length >= 2) {
      const name = operands.find(o => o.type === 'name')
      font = name ? fontNames.get(name.value) ?? null : null
    } else if (op === 'Tm' && operands.length >= 6) {
      y = operands[5].value
    } else if ((op === 'Td' || op === 'TD') && operands.length >= 2) {
      y += operands[1].value
    } else if (op === 'T*') {
      y -= 12
    } else if (op === 'Tj' || op === "'" || op === '"') {
      if (op !== 'Tj') y -= 12
      const str = [...operands].reverse().find(o => o.type === 'str' || o.type === 'hex')
      if (str) show(str.type === 'str' ? decodeLiteral(str.value) : decodeHexString(str.value))
    } else if (op === 'TJ') {
      const open = operands.map(o => o.type).lastIndexOf('[')
      if (open >= 0) {
        let text = ''
        for (const item of operands.slice(open + 1)) {
          if (item.type === 'str') text += decodeLiteral(item.value)
          else if (item.type === 'hex') text += decodeHexString(item.value)
        }
        show(text)
      }
    }
    operands = []
  }

  // Group runs whose baselines agree into one line, in reading order.
  const lines = []
  let current = null
  for (const run of runs) {
    if (current && Math.abs(current.y - run.y) < 1.5) current.text += run.text
    else { current = { y: run.y, text: run.text }; lines.push(current) }
  }
  return lines.map(line => line.text).join('\n')
}

/**
 * @returns {{ text: string, truncated: boolean, kind: string, note?: string }}
 */
export function extractPdfText(buffer) {
  const text = asBytes(buffer)
  if (!text.includes('%PDF')) return { text: '', truncated: false, kind: 'pdf', note: '这不是一个有效的 PDF 文件' }
  const objects = findObjects(text)
  const tables = decodeEntries(objects)
  const pieces = []
  for (const stream of tables.streams) {
    const piece = textFromContent(stream.text, tables)
    if (piece.trim()) pieces.push(piece)
  }
  const joined = pieces.join('\n')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    // Compatibility forms (Kangxi radicals, full-width letters) become the
    // ordinary characters a reader expects.
    .normalize('NFKC')
  const cleaned = joined.replace(/\uFFFD/g, '')
  if (!cleaned) {
    return { text: '', truncated: false, kind: 'pdf_scan', note: 'PDF 里没有可提取的文字，可能是扫描件或图片' }
  }
  if (cleaned.length > MAX_CHARS) {
    return { text: `${cleaned.slice(0, MAX_CHARS)}\n…（后面还有内容，已截断）`, truncated: true, kind: 'pdf' }
  }
  return { text: cleaned, truncated: false, kind: 'pdf' }
}
