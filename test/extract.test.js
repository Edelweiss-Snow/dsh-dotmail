import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractText, readZip, xmlToText } from '../src/extract.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = name => fs.readFileSync(path.join(here, 'fixtures', name))

test('a .docx quote is readable: the table cells and the total come through', () => {
  const out = extractText({ filename: 'quote-spruce.docx', data: fixture('quote-spruce.docx') })
  assert.equal(out.kind, 'docx')
  assert.match(out.text, /报价单/)
  assert.match(out.text, /彩色画册 A4/)
  assert.match(out.text, /500 本/)
  assert.match(out.text, /6250\.00 元/)
  assert.equal(out.truncated, false)
})

test('a .xlsx quote keeps rows and sheets apart', () => {
  const out = extractText({ filename: 'quote-cedar.xlsx', data: fixture('quote-cedar.xlsx') })
  assert.equal(out.kind, 'xlsx')
  assert.match(out.text, /项目\t数量\t单价/)
  assert.match(out.text, /彩色画册 A4\t500\t12\.5/)
  assert.match(out.text, /交期\t7 个工作日/)
  assert.match(out.text, /含 13% 增值税/)
})

test('plain text, csv and html are read without touching a zip parser', () => {
  assert.equal(extractText({ filename: 'a.txt', contentType: 'text/plain', data: Buffer.from('你好') }).text, '你好')
  const csv = extractText({ filename: 'q.csv', contentType: 'text/csv', data: Buffer.from('item,price\nA,1\n') })
  assert.match(csv.text, /item,price/)
  const html = extractText({ filename: 'q.html', contentType: 'text/html', data: Buffer.from('<p>报价 1200</p><p>交期 7 天</p>') })
  assert.equal(html.text, '报价 1200\n交期 7 天')
})

test('unreadable formats say so instead of pretending the file was empty', () => {
  const pdf = extractText({ filename: 'quote.pdf', contentType: 'application/pdf', data: Buffer.from('%PDF-1.4 ...') })
  assert.equal(pdf.kind, 'pdf')
  assert.equal(pdf.text, '')
  assert.match(pdf.note, /PDF/)

  const image = extractText({ filename: 'scan.jpg', contentType: 'image/jpeg', data: Buffer.from([0xff, 0xd8]) })
  assert.equal(image.kind, 'image')

  const weird = extractText({ filename: 'thing.bin', contentType: 'application/octet-stream', data: Buffer.from([1, 2, 3]) })
  assert.equal(weird.kind, 'unknown')
  assert.ok(weird.note)
})

test('a corrupt container is reported, never thrown', () => {
  const out = extractText({ filename: 'broken.docx', data: Buffer.from('definitely not a zip') })
  assert.equal(out.kind, 'failed')
  assert.match(out.note, /解析失败/)
})

test('very long documents are truncated with a visible marker', () => {
  const out = extractText({ filename: 'long.txt', contentType: 'text/plain', data: Buffer.from('x'.repeat(20_000)) })
  assert.equal(out.truncated, true)
  assert.match(out.text, /已截断/)
  assert.ok(out.text.length < 14_000)
})

test('the zip reader and xml flattener do what the office formats need', () => {
  const files = readZip(fixture('quote-cedar.xlsx'))
  assert.ok(files.has('xl/worksheets/sheet1.xml'))
  assert.equal(xmlToText('<w:p>一</w:p><w:p>二</w:p>'), '一\n二')
  assert.equal(xmlToText('<w:tc>甲</w:tc><w:tc>乙</w:tc>', { paragraph: /$^/ }), '甲\t乙')
})
