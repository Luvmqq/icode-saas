import QRCode from 'qrcode'
import type { Row } from './api'

export const elements = {
  qr: '二维码',
  name: '产品名称',
  serial: '序列号',
  code: '商品编号',
  batch: '生产批号',
  date: '生产日期',
  text: '文本',
  barcode: '一维条码',
  logo: '品牌图标',
}
export type LabelField = keyof typeof elements
export type LabelPart = {
  type: LabelField
  x: number
  y: number
  w: number
  h: number
  text?: string
  image?: string
}
export type Layout = {
  width: number
  height: number
  paper: 'A4' | 'ROLL'
  margin: number
  gap: number
  parts: LabelPart[]
}
export const kindName: Record<string, string> = { UNIT: '单品', CARTON: '箱标', PALLET: '托盘' }
export const modeName: Record<string, string> = {
  SINGLE: '单外码',
  INNER: '外码 ＋ 隐藏二维码',
  SCRATCH: '外码 ＋ 刮层验证码',
}
export function defaultLayout(): Layout {
  return {
    width: 70,
    height: 40,
    paper: 'A4',
    margin: 7,
    gap: 2,
    parts: [
      { type: 'qr', x: 2, y: 5, w: 30, h: 30 },
      { type: 'name', x: 33, y: 5, w: 34, h: 6 },
      { type: 'code', x: 33, y: 12, w: 34, h: 4 },
      { type: 'batch', x: 33, y: 19, w: 34, h: 4 },
      { type: 'date', x: 33, y: 24, w: 34, h: 4 },
      { type: 'serial', x: 33, y: 31, w: 34, h: 4 },
    ],
  }
}
export function grid(l: Layout) {
  if (l.paper === 'ROLL') return { cols: 1, rows: 1, total: 1, w: l.width, h: l.height, margin: 0 }
  let cols = Math.floor((210 + l.gap - 2 * l.margin) / (l.width + l.gap))
  let rows = Math.floor((297 + l.gap - 2 * l.margin) / (l.height + l.gap))
  cols = Number.isFinite(cols) ? Math.max(0, cols) : 0
  rows = Number.isFinite(rows) ? Math.max(0, rows) : 0
  return { cols, rows, total: cols * rows, w: 210, h: 297, margin: l.margin }
}

const escapeMarkup = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>'"]/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&apos;', '"': '&quot;' })[ch]!,
  )

export function svgQr(url: string) {
  const { size, data } = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules
  let d = ''
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (data[y * size + x]) {
        let len = 1
        while (x + len < size && data[y * size + x + len]) len++
        d += 'M' + (x + 4) + ' ' + (y + 4) + 'h' + len + 'v1h-' + len + 'z'
        x += len - 1
      }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 ' +
    (size + 8) +
    ' ' +
    (size + 8) +
    '"><rect width="100%" height="100%" fill="white"/><path fill="black" shape-rendering="crispEdges" d="' +
    d +
    '"/></svg>'
  )
}

// Each Code 39 symbol has 9 alternating bars and spaces. Set bits are wide elements.
function barcode(v: string) {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*'
  const patterns = [
    0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064, 0x109, 0x049, 0x148, 0x019, 0x118,
    0x058, 0x00d, 0x10c, 0x04c, 0x01c, 0x103, 0x043, 0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016,
    0x181, 0x0c1, 0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4, 0x0a8, 0x0a2, 0x08a, 0x02a, 0x094,
  ]
  let x = 10,
    d = ''
  for (const ch of '*' + v + '*') {
    const bits = patterns[alphabet.indexOf(ch)]
    for (let i = 8; i >= 0; i--) {
      const w = bits & (1 << i) ? 3 : 1
      if (!(i % 2)) d += 'M' + x + ' 0h' + w + 'v20h-' + w + 'Z'
      x += w
    }
    x++
  }
  return (
    '<svg width="100%" height="100%" viewBox="0 0 ' +
    (x + 10) +
    ' 20" preserveAspectRatio="none"><path fill="black" d="' +
    d +
    '"/></svg>'
  )
}
export function piece(part: LabelPart, r: Row) {
  const title = r.kind === 'UNIT' ? r.name || '单品' : kindName[r.kind] + ' · ' + (r.seq || r.containerId)
  const serial = String(r.serial || r.token || '样张')
  const sku = String(r.sku || serial).toUpperCase()
  if (part.type === 'qr') return svgQr((r.site || location.origin) + '/s/' + r.token)
  if (part.type === 'barcode') return barcode(/^[A-Z0-9 .$/+%-]+$/.test(sku) ? sku : serial)
  if (part.type === 'logo')
    return part.image && /^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(part.image)
      ? '<image width="100%" height="100%" href="' + part.image + '"/>'
      : ''
  const fields = {
    name: title,
    serial,
    code: r.sku || r.orderNo,
    batch: r.batchNo ? '批次 ' + r.batchNo : '物流标签',
    date: r.producedOn ? '生产 ' + String(r.producedOn).slice(0, 10) : '',
    text: part.text || '',
  }
  const text = String(fields[part.type] ?? '')
  const units = Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1.05 : 0.66), 0)
  const fontSize = Math.min(part.h * 0.79, part.w / Math.max(1, units))
  return (
    '<text x="0" y="' +
    (part.h / 2 + fontSize * 0.34) +
    '" font-family="Arial,Microsoft YaHei,sans-serif" font-size="' +
    fontSize +
    '" font-weight="' +
    (part.type === 'name' ? 700 : 400) +
    '" fill="black">' +
    escapeMarkup(text) +
    '</text>'
  )
}

export function svgLabel(layout: Layout, row: Row, inner = false) {
  const { width: w, height: h } = layout
  let content = ''
  if (inner) {
    const clock = !!row.innerToken
    const qr = Math.min(h * 0.74, w * 0.86)
    if (clock)
      content =
        '<svg x="' +
        (w - qr) / 2 +
        '" y="0" width="' +
        qr +
        '" height="' +
        qr +
        '">' +
        svgQr((row.site || location.origin) + '/i/' + row.innerToken) +
        '</svg>'
    if (row.scratch)
      content =
        '<text x="50%" y="48%" font-size="' +
        Math.min(h * 0.19, w / 13) +
        '" text-anchor="middle" font-family="monospace" font-weight="bold">' +
        escapeMarkup(row.scratch) +
        '</text>'
    content +=
      '<text x="50%" y="83%" text-anchor="middle" font-size="' +
      Math.min(h / 11, w / 13) +
      '">' +
      (clock ? '内码 · 请置于包装内' : '验证码 · 需加刮层') +
      '</text><text x="50%" y="95%" text-anchor="middle" font-size="' +
      Math.min(h / 12, w / 15) +
      '" font-family="monospace">' +
      escapeMarkup(row.serial) +
      '</text>'
  } else {
    for (const p of layout.parts) {
      content +=
        '<svg x="' +
        p.x +
        '" y="' +
        p.y +
        '" width="' +
        p.w +
        '" height="' +
        p.h +
        '" viewBox="0 0 ' +
        p.w +
        ' ' +
        p.h +
        '">' +
        piece(p, row) +
        '</svg>'
    }
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    'mm" height="' +
    h +
    'mm" viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '"><rect width="' +
    w +
    '" height="' +
    h +
    '" fill="#fff"/>' +
    content +
    '</svg>'
  )
}

async function asPng(svg: string, layout: Layout) {
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((layout.width * 300) / 25.4)
  canvas.height = Math.round((layout.height * 300) / 25.4)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('浏览器无法生成印刷图像')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  const src = URL.createObjectURL(blob)
  a.href = src
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(src), 60000)
}
export function csvData(rows: Row[]) {
  return rows
    .map(
      (r) =>
        [
          r.orderNo,
          r.seq,
          r.kind,
          r.serial,
          (r.site || location.origin) + '/s/' + r.token,
          r.innerToken ? (r.site || location.origin) + '/i/' + r.innerToken : '',
          r.scratch,
        ].join(',') + '\r\n',
    )
    .join('')
}
export function saveCsv(csv: string, name: string) {
  saveBlob(
    new Blob(['\ufeff工单,序号,类型,单品序列号,外码地址,内码地址,刮层验证码\r\n', csv], {
      type: 'text/csv;charset=utf-8',
    }),
    name + '.csv',
  )
}

type PrintFormat = 'PDF' | 'PNG' | 'SVG' | 'PRINT' | 'CSV'
function printSheets(images: string[], layout: Layout) {
  const { cols, total, w, h, margin } = grid(layout)
  // Some browsers suppress a consecutive print dialog without dispatching afterprint.
  // Never let a previous preview be included in this order's print job.
  document.getElementById('icode-print-sheet')?.remove()
  const root = document.createElement('div')
  root.id = 'icode-print-sheet'
  const style = document.createElement('style')
  style.textContent =
    '#icode-print-sheet {display:none} @media print{@page {margin:0;size:' +
    w +
    'mm ' +
    h +
    'mm} body{visibility:visible!important;margin:0!important;overflow:visible!important} body>*:not(#icode-print-sheet){display:none!important} #icode-print-sheet{display:block;color-scheme:light!important}#icode-print-sheet>div{break-after:page;display:grid;grid-template-columns:repeat(' +
    cols +
    ', ' +
    layout.width +
    'mm);grid-auto-rows:' +
    layout.height +
    'mm;gap:' +
    layout.gap +
    'mm;padding:' +
    margin +
    'mm} #icode-print-sheet>div:last-child{break-after:auto} #icode-print-sheet svg{margin:0;stroke:none} }'
  root.append(style)
  for (let start = 0; start < images.length; start += total) {
    const page = document.createElement('div')
    page.innerHTML = images.slice(start, start + total).join('')
    for (const svg of page.querySelectorAll('svg')) {
      svg.style.width = svg.getAttribute('width') || '100%'
      svg.style.height = svg.getAttribute('height') || '100%'
    }
    root.append(page)
  }
  document.body.append(root)
  const cleanup = () => root.remove()
  window.addEventListener('afterprint', cleanup, { once: true })
  window.setTimeout(cleanup, 180000)
  window.print()
}

export async function produce(
  rows: Row[],
  layout: Layout,
  format: PrintFormat,
  name: string,
  update: (status: string) => void,
) {
  if (!rows.length) throw Error('没有可输出的标签')
  const { total, w, h, cols, margin } = grid(layout)
  if (!total) throw Error('标签尺寸或页边距超出纸张')
  if (format === 'CSV') {
    saveCsv(csvData(rows), name)
    return
  }
  const cards = rows.flatMap((r) =>
    [false, ...(r.innerToken || r.scratch ? [true] : [])].map((inner) => ({
      row: r,
      inner,
      name: (r.orderNo || 'LABEL') + '-' + (r.seq || r.id) + (inner ? '-inner' : '-outer'),
    })),
  )
  if (format === 'PRINT') {
    printSheets(
      cards.map((c) => svgLabel(layout, c.row, c.inner)),
      layout,
    )
    return
  }
  if (format === 'PDF') {
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF({ unit: 'mm', format: [w, h], orientation: w > h ? 'l' : 'p', compress: true })
    for (const [i, c] of cards.entries()) {
      update('排版 ' + (i + 1) + ' / ' + cards.length)
      const n = i % total
      if (i > 0 && n === 0) doc.addPage([w, h], w > h ? 'l' : 'p')
      const image = await asPng(svgLabel(layout, c.row, c.inner), layout)
      doc.addImage(
        image,
        'PNG',
        margin + (n % cols) * (layout.width + layout.gap),
        margin + Math.floor(n / cols) * (layout.height + layout.gap),
        layout.width,
        layout.height,
        undefined,
        'FAST',
      )
    }
    saveBlob(doc.output('blob'), name + '.pdf')
    return
  }
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  for (const [i, c] of cards.entries()) {
    update('生成标签 ' + (i + 1) + ' / ' + cards.length)
    const svg = svgLabel(layout, c.row, c.inner)
    if (format === 'SVG') zip.file(c.name + '.svg', svg)
    else zip.file(c.name + '.png', (await asPng(svg, layout)).split(',')[1], { base64: true })
  }
  zip.file('manifest.csv', '\ufeff工单,序号,类型,单品序列号,外码地址,内码地址,刮层验证码\r\n' + csvData(rows))
  saveBlob(await zip.generateAsync({ type: 'blob' }), name + '.zip')
}
