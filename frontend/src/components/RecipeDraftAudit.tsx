import { formatCreatedDate } from '../lib/date-format'

export type RecipeDraftAttribution = {
  lastEditedBy?: string
  lastEditedByName?: string
  lastEditedAt?: string
  submittedBy?: string
  submittedByName?: string
  submittedAt?: string
}

export default function RecipeDraftAudit({ recipe }: { recipe: RecipeDraftAttribution }) {
  return (
    <>
      <p className="mt-1">
        <span className="font-medium text-foreground">Last edited by (draft)</span>{' '}
        {recipe.lastEditedByName || recipe.lastEditedBy || '—'}
        {recipe.lastEditedAt && ' | ' + formatCreatedDate(recipe.lastEditedAt)}
      </p>
      <p className="mt-1">
        <span className="font-medium text-foreground">Submitted by</span>{' '}
        {recipe.submittedByName || recipe.submittedBy || '—'}
        {recipe.submittedAt && ' | ' + formatCreatedDate(recipe.submittedAt)}
      </p>
    </>
  )
}
