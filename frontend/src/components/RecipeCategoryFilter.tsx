import { useEffect, useState } from 'react'
import { apiFetch } from '../lib/api'
import { useAuth } from '../lib/auth'

type Props = {
  value: string
  onChange: (value: string) => void
}

const RecipeCategoryFilter = ({ value, onChange }: Props) => {
  const { accessToken } = useAuth()
  const [categories, setCategories] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!accessToken) return
    const controller = new AbortController()
    const fetchCategories = async () => {
      setLoading(true)
      setError('')
      try {
        const names: string[] = []
        let page = 1
        let total = 0
        do {
          const params = new URLSearchParams({ page: String(page), limit: '100', isActive: 'true' })
          const data = await apiFetch<{ items?: Array<{ name?: string }>; total?: number }>(
            `/categories?${params}`, { signal: controller.signal }, accessToken,
          )
          const items = data.items ?? []
          names.push(...items.map((item) => item.name?.trim() ?? ''))
          total = data.total ?? names.length
          if (items.length < 100) break
          page += 1
        } while (names.length < total)
        if (!controller.signal.aborted) {
          setCategories(Array.from(new Set(names.filter(Boolean))).sort((a, b) => a.localeCompare(b)))
        }
      } catch {
        if (!controller.signal.aborted) setError('Unable to load categories.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void fetchCategories()
    return () => controller.abort()
  }, [accessToken])

  return (
    <div className="w-full sm:w-40">
      <select
        aria-label="Category"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={loading || Boolean(error)}
        className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
      >
        <option value="">{loading ? 'Loading categories...' : 'All categories'}</option>
        {categories.map((category) => <option key={category} value={category}>{category}</option>)}
      </select>
      {error ? <p role="alert" className="mt-1 text-xs text-red-600">{error}</p> : null}
    </div>
  )
}

export default RecipeCategoryFilter
