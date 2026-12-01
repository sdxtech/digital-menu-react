import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const load = (path, stubs = {}) => {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(
    (name) => name in stubs ? stubs[name] : require(name), module, module.exports,
  )
  return module.exports
}

test('a site without opening inventory keeps the filters and renders both charts without data', () => {
  const charts = []
  const queries = []
  const Dashboard = load('components/inventory/InventoryDashboard.tsx', {
    '@tanstack/react-query': {
      useQuery(options) {
        queries.push(options)
        return options.queryKey[0] === 'inventory-dashboard'
          ? { data: { active: false, items: [] } }
          : { data: { hasData: true, items: [{ productCode: 'IT001', stockIn: 5, stockOut: 0 }] } }
      },
    },
    recharts: {
      ...require('recharts'),
      ResponsiveContainer: ({ children }) => children,
      BarChart({ data }) {
        charts.push(data)
        return null
      },
    },
    '../../lib/api': {},
    '../../lib/inventory': load('lib/inventory.ts'),
    '../TablePagination': {},
    './InventoryItemFilter': load('components/inventory/InventoryItemFilter.tsx'),
  }).default

  const html = renderToStaticMarkup(createElement(Dashboard, {
    site: 'EMPTY',
    siteSelector: createElement('select', { 'aria-label': 'Site' }),
  }))

  assert.match(html, /aria-label="Site"/)
  assert.match(html, /role="combobox".*value="All items"/)
  assert.match(html, /From Date/)
  assert.match(html, /To Date/)
  assert.match(html, /Item Performance/)
  assert.match(html, /Top 10 Current Balance by Item/)
  assert.deepEqual(charts, [[], []])
  assert.deepEqual(queries.map(({ enabled }) => enabled), [true, false, false])
})
