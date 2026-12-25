import type { Row } from './api'

const cols = [
  ['time', '时间（北京时间）', 235],
  ['ref', '编号', 226],
  ['subject', '对象', 272],
  ['category', '分类', 150],
  ['area', '地区', 167],
  ['value', '数值', 134],
  ['note', '说明', 354],
] as const
const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[&<>]/g, (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[k]!)
function save(blob: Blob, name: string) {
  const tmp = document.createElement('a')
  tmp.href = URL.createObjectURL(blob)
  tmp.download = name
  document.body.append(tmp)
  tmp.click()
  tmp.remove()
  setTimeout(() => URL.revokeObjectURL(tmp.href), 60000)
}

export async function exportSheet(data: Row) {
  const Zip = (await import('jszip')).default
  const file = new Zip()
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const relation = (kind: string, to: string) =>
    declaration +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
    rel +
    '/' +
    kind +
    '" Target="' +
    to +
    '"/></Relationships>'
  file.file(
    '[Content_Types].xml',
    declaration +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' +
      type +
      '.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="' +
      type +
      '.worksheet+xml"/></Types>',
  )
  file.file('_rels/.rels', relation('officeDocument', 'xl/workbook.xml'))
  file.file(
    'xl/workbook.xml',
    declaration +
      '<workbook xmlns="' +
      sheet +
      '" xmlns:r="' +
      rel +
      '"><sheets><sheet name="报表" sheetId="1" r:id="rId1"/></sheets></workbook>',
  )
  file.file('xl/_rels/workbook.xml.rels', relation('worksheet', 'worksheets/sheet1.xml'))
  const values = [
    cols.map(([key, title]) => (key === 'value' ? title + '（' + data.unit + '）' : title)),
    ...data.rows.map((r: Row) => cols.map(([k]) => r[k])),
  ]
  const colXml = cols
    .map(
      ([, , w], i) =>
        '<col min="' +
        (i + 1) +
        '" max="' +
        (i + 1) +
        '" width="' +
        Math.round(w / 8) +
        '" customWidth="1"/>',
    )
    .join('')
  const rows = values
    .map(
      (row: unknown[], idx: number) =>
        '<row r="' +
        (idx + 1) +
        '">' +
        row
          .map((v, ci) => {
            const ref = String.fromCharCode(65 + ci) + (idx + 1)
            // Explicit inline strings keep user-controlled text out of spreadsheet formulas.
            return typeof v === 'number'
              ? '<c r="' + ref + '"><v>' + v + '</v></c>'
              : '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>'
          })
          .join('') +
        '</row>',
    )
    .join('')
  file.file(
    'xl/worksheets/sheet1.xml',
    declaration +
      '<worksheet xmlns="' +
      sheet +
      '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols>' +
      colXml +
      '</cols><sheetData>' +
      rows +
      '</sheetData><autoFilter ref="A1:G' +
      values.length +
      '"/></worksheet>',
  )
  save(
    await file.generateAsync({ type: 'blob', mimeType: type + '.sheet', compression: 'DEFLATE' }),
    data.title + '.xlsx',
  )
}
export async function exportPdf(data: Row, update: (status: string) => void) {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true })
  const page = document.createElement('canvas')
  page.width = 1684
  page.height = 1190
  const c = page.getContext('2d')!
  const font = 'px "Microsoft YaHei", "PingFang SC", Arial, sans-serif'
  let y = 0,
    index = 0
  function draw() {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, page.width, page.height)
    c.fillStyle = '#18231e'
    c.font = 'bold 32' + font
    c.fillText(data.title, 65, 72)
    c.font = '19' + font
    c.fillStyle = '#526760'
    c.fillText(
      '共 ' +
        data.count +
        ' 条记录    ·    ' +
        (data.topic === 'efficiency' ? '平均 ' : '合计 ') +
        data.total +
        ' ' +
        data.unit,
      65,
      116,
    )
    c.fillText('iCode     /     ' + String(index + 1).padStart(2, '0'), 1470, 76)
    c.fillStyle = '#eaf3ef'
    c.fillRect(62, 150, 1558, 52)
    c.fillStyle = '#203431'
    c.font = 'bold 17' + font
    let x = 72
    for (const [k, label, w] of cols) {
      c.fillText(k === 'value' ? label + '（' + data.unit + '）' : label, x, 183)
      x += w
    }
    y = 202
  }
  function flush() {
    if (index) pdf.addPage('a4', 'landscape')
    pdf.addImage(page.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, 297, 210)
    index++
  }
  draw()
  for (const [n, row] of data.rows.entries()) {
    c.font = '16' + font
    const lines = cols.map(([key, , width]) => {
      const text = String(row[key] ?? '—'),
        words = Array.from(text)
      let line = ''
      const stack: string[] = []
      for (const char of words) {
        if (char === '\n' || c.measureText(line + char).width >= width - 22) {
          stack.push(line)
          line = ''
        }
        if (char !== '\n') line += char
      }
      stack.push(line)
      return stack
    })
    const height = Math.max(...lines.map((x) => x.length)) * 23 + 24
    if (y + height > 1130) {
      flush()
      draw()
      update('生成 PDF · ' + n + ' / ' + data.count)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    c.font = '16' + font
    c.fillStyle = '#202923'
    let x = 72
    for (const [ci, text] of lines.entries()) {
      for (const [li, line] of text.entries()) c.fillText(line, x, y + 29 + li * 23)
      x += cols[ci][2]
    }
    y += height
    c.fillStyle = '#e0e6e3'
    c.fillRect(62, y, 1558, 1)
  }
  flush()
  save(pdf.output('blob'), data.title + '.pdf')
}
