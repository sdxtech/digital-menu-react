import type { PipelineStage, Types } from 'mongoose';
import type { ListMenuProductionsQueryDto } from './dto/list-menu-productions.query.dto';

export type ProductionBatchPage = {
  items: {
    _id: { site: string; date: string; code: string };
    ids: Types.ObjectId[];
  }[];
  total: { count: number }[];
  clients: { _id: string }[];
};

// Select complete batches before loading menus, recipes, costs, or fulfillment details.
export function productionBatchPagePipeline(
  filter: Record<string, unknown>,
  query: ListMenuProductionsQueryDto,
  drafts = false,
): PipelineStage[] {
  const trim = (field: string) => ({
    $trim: { input: { $ifNull: [`$${field}`, ''] } },
  });
  const code = trim('productionCode');
  const recordsView = query.view === 'records' || query.view === 'records-all';
  const quickView = query.view === 'storekeeper-quick-view';
  const sortByCreated = query.dateSort?.startsWith('created') ?? false;
  const sortQuickViewByCreated = quickView && sortByCreated;
  const filterQuickViewByCreated =
    quickView && Boolean(query.createdFrom || query.createdBefore);
  // The details response uses createdAt when submittedAt is missing.
  const submittedAt = { $ifNull: ['$submittedAt', '$createdAt'] };
  const quickViewDate = {
    $convert: {
      input: { $ifNull: [submittedAt, '$approvedAt'] },
      to: 'date',
      onNull: null,
    },
  };
  const salesApproval = {
    $ifNull: [
      '$salesApprovalStatus',
      {
        $cond: [
          { $eq: ['$approvalStatus', 'approved'] },
          'approved',
          'pending',
        ],
      },
    ],
  };
  const matches: Record<string, unknown>[] = [];
  if (query.batchStatus) matches.push({ batchStatus: query.batchStatus });
  if (query.view === 'approval' && query.approvalStatus === 'pending')
    matches.push({
      $or: [{ approvalStatuses: 'pending' }, { salesApprovalPending: 1 }],
    });
  else if (query.approvalStatus)
    matches.push({ approvalStatuses: query.approvalStatus });
  if (query.view === 'sales')
    matches.push({ $or: [{ salesComplete: 0 }, { returnedSales: 1 }] });
  if (query.view === 'finance-approval')
    matches.push({
      financePending: 1,
      salesReady: 1,
      managerApproved: 1,
      storeOpen: 1,
    });
  if (query.view === 'approval') matches.push({ salesReady: 1 });
  if (query.view === 'records')
    matches.push({
      $or: [
        { storeStatuses: { $in: ['fulfilled', 'cancelled'] } },
        { approvalStatuses: 'rejected' },
        { approvedRequested: 1 },
        { managerApproved: 1, financeAwaiting: 1 },
      ],
    });
  if (query.view === 'records-all')
    matches.push({
      $or: [
        { storeStatuses: { $in: ['fulfilled', 'cancelled'] } },
        { approvalStatuses: { $in: ['pending', 'rejected', 'approved'] } },
        { approvedRequested: 1 },
      ],
    });
  if (query.financeApprovalStatus)
    matches.push({
      financeBatchStatus: query.financeApprovalStatus,
      financeRequiredCount: { $gt: 0 },
    });
  const selection: Record<string, unknown> = {};
  if (query.startDate || query.endDate || query.productionDate)
    selection['_id.date'] = query.productionDate ?? {
      ...(query.startDate ? { $gte: query.startDate } : {}),
      ...(query.endDate ? { $lte: query.endDate } : {}),
    };
  if (query.clientName?.trim())
    selection.normalizedClients = query.clientName.trim().toLowerCase();
  if (filterQuickViewByCreated) {
    selection.hasMatchingCreatedDate = 1;
  } else if (query.createdFrom || query.createdBefore) {
    selection.createdAt = {
      ...(query.createdFrom ? { $gte: new Date(query.createdFrom) } : {}),
      ...(query.createdBefore ? { $lt: new Date(query.createdBefore) } : {}),
    };
  }
  const sort: Record<string, 1 | -1> = drafts
    ? { updatedAt: -1, '_id.code': 1, '_id.site': 1, '_id.date': 1 }
    : {
        [sortByCreated ? 'createdAt' : '_id.date']:
          query.dateSort?.endsWith('desc') || (quickView && !query.dateSort)
            ? -1
            : 1,
        ...(sortQuickViewByCreated ? { '_id.date': 1 } : {}),
        ...(quickView ? { productionCode: 1 } : {}),
        '_id.code': 1,
        '_id.site': 1,
      };
  if (sortByCreated && !quickView) sort['_id.date'] = 1;
  return [
    { $match: filter },
    ...(sortQuickViewByCreated
      ? [
          // Pick the first submitted menu in details order, then fall back to approval.
          {
            $set: {
              createdDatePriority: {
                $switch: {
                  branches: [
                    {
                      case: { $ne: [{ $ifNull: [submittedAt, null] }, null] },
                      then: 2,
                    },
                    { case: { $ne: [quickViewDate, null] }, then: 1 },
                  ],
                  default: 0,
                },
              },
            },
          } as PipelineStage.Set,
          {
            $sort: {
              createdDatePriority: -1,
              productionDate: 1,
              createdAt: -1,
              _id: 1,
            },
          } as PipelineStage.Sort,
        ]
      : []),
    {
      $group: {
        _id: {
          site: trim('site'),
          date: trim('productionDate'),
          code: { $cond: [{ $ne: [code, ''] }, code, { $toString: '$_id' }] },
        },
        ...(query.summaryOnly ? {} : { ids: { $push: '$_id' } }),
        ...(quickView
          ? { productionCode: { $first: code } }
          : { createdAt: { $max: submittedAt } }),
        ...(sortQuickViewByCreated
          ? {
              createdAt: {
                $first: {
                  $dateToString: {
                    date: quickViewDate,
                    format: '%Y-%m-%d',
                    onNull: '',
                  },
                },
              },
            }
          : {}),
        ...(filterQuickViewByCreated
          ? {
              hasMatchingCreatedDate: {
                $max: {
                  $cond: [
                    {
                      $and: [
                        { $ne: [quickViewDate, null] },
                        ...(query.createdFrom
                          ? [
                              {
                                $gte: [
                                  quickViewDate,
                                  new Date(query.createdFrom),
                                ],
                              },
                            ]
                          : []),
                        ...(query.createdBefore
                          ? [
                              {
                                $lt: [
                                  quickViewDate,
                                  new Date(query.createdBefore),
                                ],
                              },
                            ]
                          : []),
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
        ...(drafts ? { updatedAt: { $max: '$updatedAt' } } : {}),
        clients: { $addToSet: trim('clientName') },
        ...(query.batchStatus ? {
          batchMenus: { $push: {
            approval: '$approvalStatus', store: '$storeRequestStatus',
            sales: '$salesApprovalStatus', salesInput: trim('salesInputBy'),
            returned: trim('salesRejectionReason'), required: '$financeApprovalRequired',
            cost: '$financeCostStatus', financeSales: '$financeSalesStatus',
          } },
        } : {}),
        ...(query.financeApprovalStatus
          ? {
              financeRequiredCount: {
                $sum: {
                  $cond: [{ $eq: ['$financeApprovalRequired', true] }, 1, 0],
                },
              },
              financeRejectedCount: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$financeApprovalRequired', true] },
                        {
                          $or: [
                            { $eq: ['$financeCostStatus', 'rejected'] },
                            { $eq: ['$financeSalesStatus', 'rejected'] },
                          ],
                        },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
              financeApprovedCount: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$financeApprovalRequired', true] },
                        { $eq: ['$financeCostStatus', 'approved'] },
                        { $eq: ['$financeSalesStatus', 'approved'] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
        ...(query.view === 'approval'
          ? {
              salesApprovalPending: {
                $max: { $cond: [{ $ne: [salesApproval, 'approved'] }, 1, 0] },
              },
            }
          : {}),
        ...(query.view === 'finance-approval'
          ? {
              financePending: {
                $max: {
                  $cond: [
                    {
                      $or: [
                        { $ne: ['$financeCostStatus', 'approved'] },
                        { $ne: ['$financeSalesStatus', 'approved'] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
        ...(query.view === 'approval' || query.view === 'finance-approval'
          ? {
              salesReady: {
                $min: {
                  $cond: [
                    {
                      $and: [
                        { $isNumber: '$sellingPricePerPax' },
                        { $isNumber: '$sellingQuantity' },
                        { $eq: [trim('salesRejectionReason'), ''] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
        ...(query.view === 'finance-approval' || query.view === 'records'
          ? {
              managerApproved: {
                $min: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$approvalStatus', 'approved'] },
                        { $eq: [salesApproval, 'approved'] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
              storeOpen: {
                $min: {
                  $cond: [
                    { $eq: ['$storeRequestStatus', 'not-requested'] },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
        ...(query.view === 'records'
          ? {
              financeAwaiting: {
                $max: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$financeApprovalRequired', true] },
                        { $eq: ['$storeRequestStatus', 'not-requested'] },
                        {
                          $or: [
                            { $ne: ['$financeCostStatus', 'approved'] },
                            { $ne: ['$financeSalesStatus', 'approved'] },
                          ],
                        },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
        ...(query.clientName?.trim()
          ? {
              normalizedClients: {
                $addToSet: { $toLower: trim('clientName') },
              },
            }
          : {}),
        ...(query.approvalStatus || recordsView
          ? {
              approvalStatuses: {
                $addToSet: { $ifNull: ['$approvalStatus', 'pending'] },
              },
            }
          : {}),
        ...(recordsView
          ? {
              storeStatuses: {
                $addToSet: {
                  $ifNull: ['$storeRequestStatus', 'not-requested'],
                },
              },
              approvedRequested: {
                $max: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$approvalStatus', 'approved'] },
                        { $eq: ['$storeRequestStatus', 'requested'] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
        ...(query.view === 'sales'
          ? {
              returnedSales: {
                $max: {
                  $cond: [{ $ne: [trim('salesRejectionReason'), ''] }, 1, 0],
                },
              },
              salesComplete: {
                $min: {
                  $cond: [
                    {
                      $and: [
                        {
                          $or: [
                            { $isNumber: '$sellingPricePerPax' },
                            { $eq: [{ $type: '$sellingPricePerPax' }, 'null'] },
                          ],
                        },
                        {
                          $or: [
                            { $isNumber: '$sellingQuantity' },
                            { $eq: [{ $type: '$sellingQuantity' }, 'null'] },
                          ],
                        },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            }
          : {}),
      },
    },
    ...(query.financeApprovalStatus
      ? [
          {
            $addFields: {
              financeBatchStatus: {
                $cond: [
                  { $gt: ['$financeRejectedCount', 0] },
                  'rejected',
                  {
                    $cond: [
                      {
                        $and: [
                          { $gt: ['$financeRequiredCount', 0] },
                          {
                            $eq: [
                              '$financeRequiredCount',
                              '$financeApprovedCount',
                            ],
                          },
                        ],
                      },
                      'approved',
                      'pending',
                    ],
                  },
                ],
              },
            },
          } as PipelineStage,
        ]
      : []),
    ...(query.batchStatus ? [{ $addFields: { batchStatus: {
      $switch: {
        branches: [
          { case: { $anyElementTrue: { $map: { input: '$batchMenus', as: 'm', in: { $ne: ['$$m.returned', ''] } } } }, then: 'returned-sales' },
          ...(['cancelled', 'fulfilled'] as const).map(status => ({
            case: { $in: [status, '$storeStatuses'] }, then: status,
          })),
          { case: { $in: ['rejected', '$approvalStatuses'] }, then: 'rejected' },
          { case: { $eq: ['$approvedRequested', 1] }, then: 'requested' },
          { case: { $and: [
            { $eq: ['$approvalStatuses', ['approved']] },
            { $anyElementTrue: { $map: { input: '$batchMenus', as: 'm', in:
              { $in: ['$$m.sales', ['pending', 'rejected']] },
            } } },
          ] }, then: 'pending' },
          { case: { $and: [
            { $eq: ['$approvalStatuses', ['approved']] },
            { $anyElementTrue: { $map: { input: '$batchMenus', as: 'm', in: { $and: [
              { $eq: ['$$m.required', true] },
              { $or: [{ $ne: ['$$m.cost', 'approved'] }, { $ne: ['$$m.financeSales', 'approved'] }] },
            ] } } } },
          ] }, then: 'finance-review' },
          { case: { $in: ['pending', '$approvalStatuses'] }, then: {
            $cond: [{ $anyElementTrue: { $map: { input: '$batchMenus', as: 'm', in: { $ne: ['$$m.salesInput', ''] } } } }, 'pending', 'sales-input'],
          } },
        ], default: '',
      },
    } } } as PipelineStage] : []),
    ...(matches.length ? [{ $match: { $and: matches } } as PipelineStage] : []),
    {
      $facet: {
        items: query.summaryOnly
          ? [{ $limit: 1 }, { $project: { _id: 1 } }]
          : [
              { $match: selection },
              { $sort: sort },
              ...(query.page || query.limit
                ? [
                    { $skip: ((query.page ?? 1) - 1) * (query.limit ?? 10) },
                    { $limit: query.limit ?? 10 },
                  ]
                : []),
              { $project: { ids: 1 } },
            ],
        total: [{ $match: selection }, { $count: 'count' }],
        clients: [
          { $unwind: '$clients' },
          { $match: { clients: { $ne: '' } } },
          {
            $group: {
              _id: { $toLower: '$clients' },
              name: { $first: '$clients' },
            },
          },
          { $project: { _id: '$name' } },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ];
}
