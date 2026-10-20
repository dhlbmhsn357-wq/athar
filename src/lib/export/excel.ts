/**
 * تصدير Excel منسّق. ExcelJS بتتحمّل عند الطلب بس (dynamic import)
 * عشان ما تتقّلش التحميل على الموبايل.
 *
 * التنسيق بيتبع هوية المنصة: ترويسة كحلية، صفوف بيضا، أرقام RTL.
 */
import type { Workbook, Worksheet } from 'exceljs'

const NAVY = 'FF14243E'
const ROYAL = 'FF365BCB'
const ICE = 'FFE5EAF3'
const IVORY = 'FFF7F8FC'
const GOLD = 'FFC69B58'

export interface Column { header: string; key: string; width?: number; money?: boolean }

function styleHeader(ws: Worksheet, row: number, cols: number) {
  const r = ws.getRow(row)
  r.height = 26
  r.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11, name: 'Arial' }
  r.alignment = { vertical: 'middle', horizontal: 'right' }
  for (let c = 1; c <= cols; c++) {
    r.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
    r.getCell(c).border = { bottom: { style: 'thin', color: { argb: ROYAL } } }
  }
}

/** عنوان التقرير فوق الجدول */
function titleBlock(ws: Worksheet, cols: number, title: string, subtitle: string) {
  ws.mergeCells(1, 1, 1, cols)
  const t = ws.getCell(1, 1)
  t.value = title
  t.font = { bold: true, size: 16, color: { argb: NAVY }, name: 'Arial' }
  t.alignment = { horizontal: 'right', vertical: 'middle' }
  ws.getRow(1).height = 30

  ws.mergeCells(2, 1, 2, cols)
  const s = ws.getCell(2, 1)
  s.value = subtitle
  s.font = { size: 10, color: { argb: 'FF65748B' }, name: 'Arial' }
  s.alignment = { horizontal: 'right' }
  ws.getRow(3).height = 6
}

/** جدول منسّق يبدأ من صف محدد، وبيرجّع رقم الصف اللي بعده */
export function addTable(ws: Worksheet, startRow: number, columns: Column[], rows: Record<string, unknown>[]): number {
  const head = ws.getRow(startRow)
  columns.forEach((c, i) => { head.getCell(i + 1).value = c.header })
  styleHeader(ws, startRow, columns.length)

  rows.forEach((row, ri) => {
    const r = ws.getRow(startRow + 1 + ri)
    r.height = 20
    columns.forEach((c, ci) => {
      const cell = r.getCell(ci + 1)
      cell.value = (row[c.key] ?? '') as string | number
      cell.font = { size: 10, name: 'Arial', color: { argb: 'FF14243E' } }
      cell.alignment = { horizontal: 'right', vertical: 'middle' }
      cell.border = { bottom: { style: 'hair', color: { argb: ICE } } }
      if (ri % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: IVORY } }
      if (c.money) { cell.numFmt = '#,##0 "ج.م"'; cell.alignment = { horizontal: 'left', vertical: 'middle' } }
      else if (typeof cell.value === 'number') cell.alignment = { horizontal: 'center', vertical: 'middle' }
    })
  })
  columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width ?? 18 })
  return startRow + rows.length + 2
}

/** صف ملخص بخلفية ذهبية خفيفة */
export function addSummary(ws: Worksheet, row: number, pairs: [string, string | number][]): number {
  pairs.forEach(([k, v], i) => {
    const r = ws.getRow(row + i)
    r.height = 20
    const a = r.getCell(1); const b = r.getCell(2)
    a.value = k; b.value = v
    a.font = { size: 10, name: 'Arial', color: { argb: 'FF65748B' } }
    b.font = { size: 11, bold: true, name: 'Arial', color: { argb: NAVY } }
    a.alignment = { horizontal: 'right' }; b.alignment = { horizontal: 'right' }
    a.border = { bottom: { style: 'hair', color: { argb: ICE } } }
    b.border = { bottom: { style: 'hair', color: { argb: ICE } } }
  })
  return row + pairs.length + 2
}

export interface SheetSpec {
  name: string
  title: string
  subtitle: string
  summary?: [string, string | number][]
  sections?: { heading: string; columns: Column[]; rows: Record<string, unknown>[] }[]
}

/** ينشئ الملف كـ Blob — للتنزيل أو لوضعه جوه ZIP */
export async function workbookBlob(sheets: SheetSpec[]): Promise<Blob> {
  const ExcelJS = await import('exceljs')
  const wb: Workbook = new ExcelJS.Workbook()
  wb.creator = 'أثر'
  wb.created = new Date()

  for (const spec of sheets) {
    const ws = wb.addWorksheet(spec.name, {
      views: [{ rightToLeft: true, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    })
    const widest = Math.max(2, ...(spec.sections ?? []).map((s) => s.columns.length))
    titleBlock(ws, widest, spec.title, spec.subtitle)

    let row = 4
    if (spec.summary?.length) row = addSummary(ws, row, spec.summary)
    for (const sec of spec.sections ?? []) {
      const h = ws.getCell(row, 1)
      h.value = sec.heading
      h.font = { bold: true, size: 12, color: { argb: GOLD }, name: 'Arial' }
      h.alignment = { horizontal: 'right' }
      row = addTable(ws, row + 1, sec.columns, sec.rows)
    }
  }

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** ينشئ الملف وينزّله */
export async function downloadWorkbook(fileName: string, sheets: SheetSpec[]) {
  const url = URL.createObjectURL(await workbookBlob(sheets))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
