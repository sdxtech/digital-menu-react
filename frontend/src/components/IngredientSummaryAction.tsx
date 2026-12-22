import { useState, type ReactNode } from 'react'
import { apiFetch } from '../lib/api'
import type { StoreRequestSummaryIngredient } from '../lib/store-request-summary'

type Props = {
  children: (cells: {
    quantityCell: ReactNode
    actionCell: ReactNode
  }) => ReactNode
  formatQuantity: (qty: number) => string
  ingredient: StoreRequestSummaryIngredient
  accessToken?: string | null
  onSaved: () => Promise<unknown>
}

export default function IngredientSummaryAction({
  ingredient,
  children,
  formatQuantity,
  accessToken,
  onSaved,
}: Props) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const sources = ingredient.editSources ?? []
  const enabled =
    sources.length > 0 && sources.every((source) => source.pending)
  const save = async () => {
    const qty = Number(value)
    if (!value.trim() || !Number.isFinite(qty) || qty < 0) {
      setError('Enter a valid non-negative SR Qty.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await apiFetch(
        '/menu-productions/batch/ingredient-sr-qty',
        {
          method: 'PATCH',
          body: JSON.stringify({ qty, sources }),
        },
        accessToken ?? undefined,
      )
      await onSaved()
      setEditing(false)
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Failed to save SR Qty.',
      )
    } finally {
      setSaving(false)
    }
  }
  const cancel = () => {
    setEditing(false)
    setError('')
  }
  const quantityCell = (
    <td className="px-3 py-3">
      {editing ? (
        <input
          autoFocus
          aria-label={`SR Qty ${ingredient.name}`}
          aria-invalid={Boolean(error)}
          type="number"
          min="0"
          step="any"
          value={value}
          disabled={saving}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !saving) void save()
            if (event.key === 'Escape' && !saving) cancel()
          }}
          className="h-9 w-full min-w-0 rounded-md border border-primary bg-white px-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
        />
      ) : (
        formatQuantity(ingredient.qty)
      )}
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </td>
  )
  const actionCell = (
    <td className="px-3 py-3">
      <div className="flex flex-nowrap items-center gap-2">
        {editing ? (
          <>
            <button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              aria-label={saving ? 'Saving SR Qty' : 'Save SR Qty'}
              title="Save"
              className="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap px-3 text-xs font-semibold rounded-md border border-primary bg-primary text-white transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={cancel}
              aria-label="Cancel editing SR Qty"
              title="Cancel"
              className="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap px-3 text-xs font-semibold rounded-md border border-border bg-white text-muted transition-colors hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!enabled}
            aria-label={`Edit SR Qty ${ingredient.name}`}
            title={
              enabled
                ? 'Edit SR Qty'
                : 'All contributing menus must be pending approval.'
            }
            onClick={() => {
              setValue(String(ingredient.qty))
              setEditing(true)
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-primary/40 bg-primary/5 text-primary transition-colors hover:border-primary hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <i className="bi bi-pencil" aria-hidden="true" />
          </button>
        )}
      </div>
    </td>
  )
  return children({ quantityCell, actionCell })
}
