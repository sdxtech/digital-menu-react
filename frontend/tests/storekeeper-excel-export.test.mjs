import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import ExcelJS from 'exceljs'

const require = createRequire(import.meta.url)
const load = (name, stubs = {}) => {
  if (name in stubs) return stubs[name]
  const source = readFileSync(new URL(`../src/lib/${name.replace(/^\.\//, '').replace(/\.ts$/, '')}.ts`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(
    dependency => dependency.startsWith('.') ? load(dependency, stubs) : require(dependency),
    module, module.exports,
  )
  return module.exports
}
const exports = load('./storekeeper-excel-export', { './spreadsheet-export': {} })
const ingredient = { productCode: 'IT001', ingredientType: 'IT', name: 'Rice', vendor: 'Supplier', unitOfMeasures: 'kg', qty: 1.234567, prodQty: 100, prodUomCode: 'gram' }
const groups = [{ items: [{ clientName: 'Client', ingredients: [ingredient, { ...ingredient, qty: 2, prodUomCode: 'kg' }] }] }]
const sheets = [
  { name: 'Store Request', rows: [['QTY', 'Unit', 'Prod QTY', 'Prod UOM'], [3, 'Kg', 100, 'Gram']] },
  { name: 'Ingredient Summary', rows: [['SR QTY', 'Prod QTY']] },
]

test('Storekeeper Excel filenames match PDF dates and ranges', () => {
  assert.equal(exports.storekeeperRequestFilename('2026-12-21'), 'SR-21-12-2026.xlsx')
  assert.equal(exports.storekeeperBulkFilename('2026-12-21', '2026-12-21'), 'SR-21-12-2026.xlsx')
  assert.equal(exports.storekeeperBulkFilename('2026-12-21', '2026-12-23'), 'SR-21-12-2026-sd-23-12-2026.xlsx')
})

test('Excel restores columns and aggregates current quantities independently of production UOM', async () => {
  const { buildSpreadsheetBuffer } = load('./spreadsheet-export', { './turnstile': {} })
  for (const bulk of [false, true]) {
    const restored = exports.buildStorekeeperExcelSheets(sheets, groups, bulk)
    assert.deepEqual(restored[0].rows, [['QTY', 'Unit'], [3, 'Kg']])
    assert.deepEqual(restored[1].rows[0], [bulk ? 'Product Type' : 'Client Name', bulk ? 'Product Code' : 'IT Code', 'Ingredient Name', 'Vendor', 'QTY', 'Unit'])
    assert.equal(restored[1].rows.length, 2)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await buildSpreadsheetBuffer(restored))
    assert.equal(workbook.worksheets[1].getCell('E2').value, 3.234567)
    assert.equal(workbook.worksheets[1].getCell('E2').numFmt, '0.######')
  }
  const history = exports.buildStorekeeperExcelSheets([{ name: 'Issuance History', rows: [['Planned QTY', 'Actual QTY', 'Variance', 'Batch Note', 'Prod QTY', 'Prod UOM'], [3, 2, -1, 'Note', 100, 'Gram']] }], groups)
  assert.deepEqual(history[0].rows, [['Planned QTY', 'Actual QTY', 'Variance', 'Batch Note'], [3, 2, -1, 'Note']])
})

test('PDF receives the original filename, sheets, summary and approval groups', async () => {
  const calls = []
  const api = load('./storekeeper-excel-export', {
    './spreadsheet-export': { downloadSpreadsheet: (...args) => { calls.push(args); return true } },
    './ingredient-summary-print': { chooseSummaryExportFormat: async () => 'pdf' },
  })
  const summary = sheets[1]
  assert.equal(await api.downloadStorekeeperSpreadsheet('SR-21-12-2026.xlsx', sheets, groups, undefined, summary), true)
  assert.deepEqual(calls[0], ['SR-21-12-2026.xlsx', sheets, summary, 'pdf', groups])
  await api.downloadStorekeeperSpreadsheet('SR-21-12-2026.xlsx', sheets, groups, 'excel')
  assert.equal(calls[1][0], calls[0][0])
  assert.deepEqual(calls[1][1][0].rows[0], ['QTY', 'Unit'])
})
