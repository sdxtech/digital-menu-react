import { verifyBrowserExport } from './turnstile'
import type { SummaryPrintGroup } from './ingredient-summary-print'

type SpreadsheetDecimalCell = {
  kind: 'decimal'
  value: number
  format?: 'integer' | 'quantity' | 'money'
}

export type SpreadsheetCell =
  | string
  | number
  | Date
  | SpreadsheetDecimalCell
  | null
  | undefined

export type SpreadsheetSheet = {
  name: string
  rows: SpreadsheetCell[][]
}

const INTEGER_FORMAT = '#,##0'
const DECIMAL_FORMAT = '0.######'
const QUANTITY_FORMAT = '0.##'
const DATE_FORMAT = 'dd/mm/yyyy'

const sanitizeWorksheetName = (value: string) => {
  const cleaned = value.replace(/[\\/:*?[\]]/g, '-').trim() || 'Sheet'
  return cleaned.length > 31 ? cleaned.slice(0, 31) : cleaned
}

const getCellDisplayLength = (value: SpreadsheetCell) => {
  if (value instanceof Date) return DATE_FORMAT.length
  if (isSpreadsheetDecimalCell(value)) return String(value.value).length
  return value === null || value === undefined ? 0 : String(value).length
}

const parseSpreadsheetNumber = (value: unknown): number | '' => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : ''
  }
  if (typeof value !== 'string' || !value.trim()) return ''

  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : ''
}

const isSpreadsheetDecimalCell = (
  value: SpreadsheetCell,
): value is SpreadsheetDecimalCell =>
  typeof value === 'object' &&
  value !== null &&
  !(value instanceof Date) &&
  value.kind === 'decimal'

export const toSpreadsheetInteger = (value: unknown): number | '' => {
  const parsed = parseSpreadsheetNumber(value)
  return parsed === '' ? '' : Math.trunc(parsed)
}

export const toSpreadsheetDecimal = (
  value: unknown,
  format?: 'integer' | 'money',
): SpreadsheetDecimalCell | '' => {
  const parsed = parseSpreadsheetNumber(value)
  return parsed === '' ? '' : { kind: 'decimal', value: parsed, ...(format ? { format } : {}) }
}

export const toSpreadsheetSrQuantity = (value: unknown, costCalculationVersion?: number): SpreadsheetDecimalCell | '' => {
  if (costCalculationVersion === 2) return toSpreadsheetDecimal(value)
  const parsed = parseSpreadsheetNumber(value)
  return parsed === '' ? '' : { kind: 'decimal', value: Number(parsed.toFixed(2)), format: 'quantity' }
}

export const toSpreadsheetDate = (value: unknown): Date | '' => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value
  }
  if (typeof value !== 'string' || !value.trim()) return ''

  const text = value.trim()
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1])
    const month = Number(dateOnlyMatch[2])
    const day = Number(dateOnlyMatch[3])
    // ExcelJS converts Date values to serial numbers from their UTC timestamp.
    // Using local midnight here makes date-only values move to the previous day
    // in positive-offset time zones (for example, UTC+7). Keep civil dates at
    // UTC midnight so the exported calendar date remains unchanged.
    const parsed = new Date(Date.UTC(year, month - 1, day))
    if (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ) {
      return parsed
    }
    return ''
  }

  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? '' : parsed
}

export const buildSpreadsheetBuffer = async (sheets: SpreadsheetSheet[]) => {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Digital Menu'
  workbook.created = new Date()

  sheets.forEach((sheet) => {
    const worksheet = workbook.addWorksheet(sanitizeWorksheetName(sheet.name))
    worksheet.addRows(
      sheet.rows.map((row) =>
        row.map((cell) => {
          if (isSpreadsheetDecimalCell(cell)) return cell.value
          return cell === null || cell === undefined ? '' : cell
        }),
      ),
    )

    const headerRow = worksheet.getRow(1)
    headerRow.font = { bold: true }
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFD9E1F2' },
    }
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' }
    worksheet.views = [{ state: 'frozen', ySplit: 1 }]

    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return
      row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
        const sourceCell = sheet.rows[rowNumber - 1]?.[columnNumber - 1]
        if (cell.value instanceof Date) {
          cell.numFmt = DATE_FORMAT
        } else if (isSpreadsheetDecimalCell(sourceCell)) {
          cell.numFmt = sourceCell.format === 'money' ? '#,##0.00' : sourceCell.format === 'integer' || Number.isInteger(sourceCell.value)
            ? INTEGER_FORMAT
            : sourceCell.format === 'quantity' ? QUANTITY_FORMAT : DECIMAL_FORMAT
        } else if (typeof cell.value === 'number') {
          cell.numFmt = INTEGER_FORMAT
        }
      })
    })

    const columnCount = sheet.rows.reduce((maximum, row) => Math.max(maximum, row.length), 0)
    for (let columnIndex = 1; columnIndex <= columnCount; columnIndex += 1) {
      const maximumLength = sheet.rows.reduce((maximum, row) =>
        Math.max(maximum, getCellDisplayLength(row[columnIndex - 1])), 0)
      worksheet.getColumn(columnIndex).width = Math.min(
        36,
        Math.max(10, maximumLength + 2),
      )
    }
  })

  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(buffer)
}

const downloadSpreadsheetFile = async (
  filename: string,
  sheets: SpreadsheetSheet[],
  pdfSummary?: SpreadsheetSheet,
  format?: 'excel' | 'pdf',
  printGroups?: SummaryPrintGroup[],
  captchaVerified = false,
) => {
  const summary = pdfSummary ?? sheets.find((sheet) => sheet.name === 'Ingredient Summary')
  if (summary) {
    const { chooseSummaryExportFormat, printIngredientSummary } = await import('./ingredient-summary-print')
    const selectedFormat = format ?? await chooseSummaryExportFormat()
    if (selectedFormat === 'cancel') return false
    if (selectedFormat === 'pdf') {
      if (summary.rows.length <= 1) {
        window.alert('No ingredient summary data found.')
        return false
      }
      if (!captchaVerified && !await verifyBrowserExport()) return false
      printIngredientSummary(summary, filename, sheets, printGroups)
      return true
    }
  }
  if (!captchaVerified && !await verifyBrowserExport()) return false
  const bytes = await buildSpreadsheetBuffer(sheets)
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
  return true
}

export const downloadSpreadsheet = async (...args: Parameters<typeof downloadSpreadsheetFile>) => {
  try {
    return await downloadSpreadsheetFile(...args)
  } catch (error) {
    window.alert(error instanceof Error ? error.message : 'Export failed. Please try again.')
    return false
  }
}
