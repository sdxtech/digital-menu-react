import ProductionInformation from './ProductionInformation'
import type { SummaryPrintMenu } from '../lib/ingredient-summary-print'
import { getApprovalStatusLabel, getStoreRequestStatusLabel } from '../lib/status-labels'
import { getRecordStatusLabel } from '../app/UnitManagerMenuProductionRecordsPage'

type StorekeeperProductionMenu = SummaryPrintMenu & {
  submittedAt?: string
  salesInputBy?: string
  clientName?: string
  financeSalesStatus?: 'pending' | 'approved' | 'rejected'
  financeSalesReviewedBy?: string
  storeRequestStatus?: 'not-requested' | 'requested' | 'fulfilled' | 'cancelled'
  fulfilledBy?: string
  cancelledBy?: string
}

type Props = {
  group: {
    productionCode?: string
    date: string
    items: StorekeeperProductionMenu[]
    fulfillment?: { status?: 'fulfilled' | 'cancelled'; completedBy?: string }
  }
}

const names = (values: Array<string | undefined>) =>
  Array.from(new Set(values.map((value) => value?.trim()).filter(Boolean))).join(', ')

const StorekeeperProductionInformation = ({ group }: Props) => {
  const items = group.items
  const financeItems = items.map((item) => ({
    ...item,
    approvalStatus: item.approvalStatus ?? ('pending' as const),
  }))
  let status: 'requested' | 'fulfilled' | 'cancelled' = 'requested'
  if (items.some((item) => item.storeRequestStatus === 'fulfilled')) status = 'fulfilled'
  if (items.some((item) => item.storeRequestStatus === 'cancelled')) status = 'cancelled'
  status = group.fulfillment?.status ?? status

  return (
    <ProductionInformation
      financeItems={financeItems}
      productionCode={group.productionCode}
      createdAt={items.find((item) => item.submittedAt)?.submittedAt}
      submittedBy={names(items.map((item) => item.submittedByName))}
      admin={names(items.map((item) => item.salesInputBy))}
      reviewedBy={names(items.map((item) => item.reviewedBy))}
      storekeeper={group.fulfillment?.completedBy || names(items.map((item) => item.fulfilledBy || item.cancelledBy))}
      batchStatus={getRecordStatusLabel(status)}
      productionDate={group.date}
      client={names(items.map((item) => item.clientName))}
      totalMenu={items.length}
      approvalStatus={names(financeItems.map((item) => getApprovalStatusLabel(item.approvalStatus)))}
      storeRequestStatus={names(items.map((item) => getStoreRequestStatusLabel(item.storeRequestStatus ?? 'not-requested')))}
    />
  )
}

export default StorekeeperProductionInformation
