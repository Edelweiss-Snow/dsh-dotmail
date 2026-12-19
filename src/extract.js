import { inflateRawSync } from 'node:zlib'
import { extractPdfText } from './pdf.js'

/**
 * Read what is inside an attachment, without new dependencies.
 *
 * Dotmail's showcase is "compare these two quotes", which needs the text of a
 * document, not its name. We open the common office containers ourselves:
 * text, csv, html, docx and xlsx are plain text or zip+XML, so no parser
 * library is needed. Everything else is reported as unreadable instead of
 * being silently treated as empty.
 */

const MAX_CHARS = 12000
const MAX_UNZIPPED = 24 * 1024 * 1024

const TEXTUAL = /^(text\/|application\/(json|xml|csv|x-yaml|yaml|rtf)$)/i

function decodeEntities(value) {
  return String(value)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
}

/** Strip XML markup while keeping paragraph and cell boundaries readable. */
export function xmlToText(xml, { paragraph = /<\/(?:w:p|a:p|text:p)>/gi, cell = /<\/(?:w:tc|a:tc)>/gi } = {}) {
  let s = String(xml)
  s = s.replace(cell, '\t')
  s = s.replace(paragraph, '\n')
  s = s.replace(/<w:tab\b[^>]*\/>/gi, '\t')
  s = s.replace(/<w:br\b[^>]*\/>/gi, '\n')
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  // Tabs separate cells; only runs of spaces inside a line are collapsed.
  return s.split('\n')
    .map(line => line.replace(/ +/g, ' ').replace(/\t+/g, '\t').replace(/^\s+|\s+$/g, ''))
    .filter(Boolean).join('\n')
}

/** Minimal ZIP reader: central directory + local headers, stored or deflated. */
export function readZip(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd < 0) throw new Error('not a zip container')
  const count = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  const files = new Map()
  let at = cdOffset
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break
    const method = buf.readUInt16LE(at + 10)
    const compressedSize = buf.readUInt32LE(at + 20)
    const nameLength = buf.readUInt16LE(at + 28)
    const extraLength = buf.readUInt16LE(at + 30)
    const commentLength = buf.readUInt16LE(at + 32)
    const localOffset = buf.readUInt32LE(at + 42)
    const name = buf.slice(at + 46, at + 46 + nameLength).toString('utf8')
    at += 46 + nameLength + extraLength + commentLength
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) continue
    const localName = buf.readUInt16LE(localOffset + 26)
    const localExtra = buf.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localName + localExtra
    const raw = buf.slice(start, start + compressedSize)
    if (start + compressedSize > buf.length) continue
    if (method === 0) files.set(name, raw)
    else if (method === 8) {
      try { files.set(name, inflateRawSync(raw, { maxOutputLength: MAX_UNZIPPED })) } catch { /* skip unreadable member */ }
    }
  }
  return files
}

function limit(text) {
  const clean = String(text ?? '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (clean.length <= MAX_CHARS) return { text: clean, truncated: false }
  return { text: `${clean.slice(0, MAX_CHARS)}\n…（后面还有内容，已截断）`, truncated: true }
}

function fromDocx(buf) {
  const files = readZip(buf)
  const body = files.get('word/document.xml')
  if (!body) throw new Error('docx has no document.xml')
  return xmlToText(body.toString('utf8'))
}

function fromXlsx(buf) {
  const files = readZip(buf)
  const shared = files.get('xl/sharedStrings.xml')
  const strings = shared
    ? [...shared.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => xmlToText(m[1], { paragraph: /$^/, cell: /$^/ }))
    : []
  const sheets = [...files.keys()].filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort()
  const out = []
  for (const name of sheets) {
    const xml = files.get(name).toString('utf8')
    const rows = [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)]
    const lines = []
    for (const row of rows) {
      const cells = [...row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attrs, inner]) => {
        const value = /<v>([\s\S]*?)<\/v>/.exec(inner)
        if (!value) {
          const inline = /<is>([\s\S]*?)<\/is>/.exec(inner)
          return inline ? xmlToText(inline[1], { paragraph: /$^/, cell: /$^/ }) : ''
        }
        if (/t="s"/.test(attrs)) return strings[Number(value[1])] ?? ''
        return decodeEntities(value[1])
      })
      lines.push(cells.join('\t'))
    }
    if (lines.length) out.push(`【${name.split('/').pop()}】\n${lines.join('\n')}`)
  }
  return out.join('\n\n')
}

function fromHtml(html) {
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)
  return xmlToText(body ? body[1] : html, { paragraph: /<\/(?:p|div|tr|h[1-6]|li)>/gi, cell: /<\/t[dh]>/gi })
}

/**
 * @returns {{ text: string, truncated: boolean, kind: string, note?: string }}
 * Never throws for an unsupported type: the caller shows the note instead of
 * pretending the attachment was empty.
 */
export function extractText({ filename = '', contentType = '', data }) {
  const name = String(filename).toLowerCase()
  const type = String(contentType).toLowerCase().split(';')[0].trim()
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data ?? [])
  if (!buf.length) return { text: '', truncated: false, kind: 'empty', note: '附件是空的' }
  try {
    if (name.endsWith('.docx') || type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      return { ...limit(fromDocx(buf)), kind: 'docx' }
    }
    if (name.endsWith('.xlsx') || type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
      return { ...limit(fromXlsx(buf)), kind: 'xlsx' }
    }
    if (name.endsWith('.html') || name.endsWith('.htm') || type === 'text/html') {
      return { ...limit(fromHtml(buf.toString('utf8'))), kind: 'html' }
    }
    if (TEXTUAL.test(type) || /\.(txt|csv|md|json|xml|ya?ml|log)$/.test(name)) {
      return { ...limit(buf.toString('utf8')), kind: 'text' }
    }
    if (name.endsWith('.pdf') || type === 'application/pdf') {
      // Ordinary text PDFs are read; a scan has no text and says so.
      return extractPdfText(buf)
    }
    if (/\.(png|jpe?g|gif|webp|heic)$/.test(name) || /^image\//.test(type)) {
      return { text: '', truncated: false, kind: 'image', note: '这是图片，内容无法转成文字' }
    }
    if (/\.(zip|rar|7z|tar|gz)$/.test(name)) {
      return { text: '', truncated: false, kind: 'archive', note: '这是压缩包，需要先解压才能读' }
    }
    return { text: '', truncated: false, kind: 'unknown', note: '这种文件格式暂时读不了' }
  } catch (error) {
    return { text: '', truncated: false, kind: 'failed', note: `附件解析失败：${String(error?.message ?? error).slice(0, 120)}` }
  }
}
