import { ConflictException } from '@nestjs/common';
import type { ClientSession, Connection } from 'mongoose';
import { InventoryService } from './inventory.service';
import { Workbook } from 'exceljs';
import { InventoryQueryDto } from './inventory.dto';

describe('Inventory database prerequisites', () => {
  it('lists recorded PO receipts with literal search, pagination and safe source details', async () => {
    const recorded = [
      'receipt-po:PO/[1]',
      'receipt:manual',
      'receipt-edit:old:req',
    ].map((sourceKey, index) => ({
      _id: `receipt-${index}`,
      reference: 'PO/[1]',
      sourceKey,
      occurredAt: new Date('2026-11-18T17:00:00Z'),
      createdAt: new Date(),
      actor: 'Storekeeper (internal-id)',
      lines: [],
      ...(index === 0 ? { reversedAt: new Date() } : {}),
      payloadHash: 'internal',
    }));
    const chain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: () => Promise.resolve(recorded),
    };
    const find = jest.fn().mockReturnValue(chain);
    const countDocuments = jest.fn().mockResolvedValue(3);
    const inventory = new InventoryService(
      {} as never,
      {} as never,
      { find, countDocuments } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const result = await inventory.purchaseOrderHistory('S001', {
      ...new InventoryQueryDto(),
      search: 'PO/[1]',
      page: 2,
      limit: 20,
      from: '2026-11-19',
      to: '2026-11-20',
    });
    const filter = find.mock.calls[0] as unknown as [
      {
        site: string;
        kind: string;
        reference: RegExp;
        $or: Array<{ reference: RegExp }>;
        occurredAt: { $gte: Date; $lte: Date };
      },
    ];
    expect(filter[0]).toMatchObject({ site: 'S001', kind: 'receipt' });
    expect(filter[0].reference.test('   ')).toBe(false);
    expect(filter[0].reference.test('PO/1')).toBe(true);
    expect(filter[0].$or[0].reference.test('PO/[1]')).toBe(true);
    expect(filter[0].$or[0].reference.test('PO/1')).toBe(false);
    expect(filter[0].occurredAt.$gte).toEqual(new Date('2026-11-18T17:00:00Z'));
    expect(chain.skip).toHaveBeenCalledWith(20);
    expect(chain.limit).toHaveBeenCalledWith(20);
    expect(countDocuments).toHaveBeenCalledWith(filter[0]);
    expect(result.items.map((item) => item.source)).toEqual([
      'import',
      'manual',
      'edit',
    ]);
    expect(result.items[0].reversedAt).toBeDefined();
    expect(result.items[0].actor).toBe('Storekeeper');
    expect(result.items[0]).not.toHaveProperty('payloadHash');
    expect(result.items[0]).not.toHaveProperty('sourceKey');
    expect(result.total).toBe(3);
  });
  it('matches legacy manual PO references literally, ignoring case and outer whitespace', async () => {
    const exists = jest
      .fn<Promise<{ _id: string }>, [unknown]>()
      .mockResolvedValue({ _id: 'saved' });
    const inventory = new InventoryService(
      {} as never,
      {} as never,
      { exists } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      inventory.checkPurchaseOrder('S001', ' po/[1]. '),
    ).resolves.toEqual({ alreadyImported: true });
    const filter = exists.mock.calls[0][0] as {
      site: string;
      kind: string;
      $or: Array<{ reference?: RegExp }>;
    };
    expect(filter.site).toBe('S001');
    expect(filter.kind).toBe('receipt');
    const pattern = filter.$or[1].reference!;
    expect(pattern.test('  PO/[1].  ')).toBe(true);
    expect(pattern.test('PO/1x')).toBe(false);
    await expect(inventory.checkPurchaseOrder('S001', ' ')).resolves.toEqual({
      alreadyImported: false,
    });
    expect(exists).toHaveBeenCalledTimes(1);
  });

  it('rejects a duplicate manual receipt before normalizing or writing stock', async () => {
    const session = {
      withTransaction: async (work: () => Promise<unknown>) => work(),
      endSession: jest.fn(),
    };
    const create = jest.fn();
    const inventory = new InventoryService(
      { startSession: () => Promise.resolve(session) } as never,
      {
        findOneAndUpdate: () => ({ lean: () => Promise.resolve({}) }),
      } as never,
      {
        findOne: () => ({
          session: () => ({ lean: () => Promise.resolve(null) }),
        }),
        exists: () => ({ session: () => Promise.resolve({ _id: 'existing' }) }),
        create,
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const normalize = jest.spyOn(inventory, 'normalizeLines');
    await expect(
      inventory.createReceipt(
        'S001',
        {
          requestId: 'request',
          receivedDate: '2026-11-19',
          reference: 'PO/1',
          lines: [],
        },
        { id: 'user', name: 'Storekeeper' },
      ),
    ).rejects.toThrow('sudah pernah masuk');
    expect(normalize).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    { actualQty: 5, expectedDelta: -1 },
    { actualQty: 6, expectedDelta: null },
  ])(
    'checks the net issue correction within the write session',
    async ({ actualQty, expectedDelta }) => {
      const material = {
        productCode: 'IT001',
        name: 'Rice',
        unitOfMeasures: 'KG',
      };
      const session = {} as ClientSession;
      const inSession = jest
        .fn()
        .mockResolvedValue([{ ...material, quantity: 1 }]);
      const issueUpdate = jest.fn().mockResolvedValue(undefined);
      const ledgerCreate = jest.fn().mockResolvedValue(undefined);
      const inventory = new InventoryService(
        {} as never,
        {
          findOne: () => ({
            session: () => ({ lean: () => Promise.resolve({}) }),
          }),
        } as never,
        {
          aggregate: () => ({ session: inSession }),
          create: ledgerCreate,
        } as never,
        {
          findOne: () => ({
            session: () => ({
              lean: () =>
                Promise.resolve({
                  lines: [{ ...material, quantity: 4 }],
                  revision: 1,
                }),
            }),
          }),
          updateOne: issueUpdate,
        } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      jest
        .spyOn(inventory, 'normalizeLines')
        .mockResolvedValue([{ ...material, quantity: actualQty }]);
      const write = inventory.recordIssue(
        'S001',
        'batch',
        '2026-11-18',
        ['menu'],
        [{ ...material, actualQty }],
        'Storekeeper',
        undefined,
        session,
      );
      if (expectedDelta === null) {
        await expect(write).rejects.toThrow('Insufficient stock for IT001');
        expect(issueUpdate).not.toHaveBeenCalled();
        expect(ledgerCreate).not.toHaveBeenCalled();
      } else {
        await expect(write).resolves.toBeUndefined();
        expect(ledgerCreate).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              occurredAt: new Date('2026-11-17T17:00:00Z'),
              lines: [{ ...material, quantity: expectedDelta }],
            }),
          ],
          { session },
        );
      }
      expect(inSession).toHaveBeenCalledWith(session);
    },
  );

  it('saves a separate received date for each PO and rejects invalid dates', async () => {
    const workbook = new Workbook();
    workbook.addWorksheet('Sheet1').addRows([
      [
        'Display Name',
        'Order Lines/Product/Product Code',
        'Order Lines/Product',
        'Order Lines/Quantity',
        'Order Lines/Unit of Measure',
        'R',
      ],
      ['PO/1', 'IT001', 'Rice', 20, 'PCS', 18],
      ['PO/2', 'IT001', 'Rice', 10, 'KG', 8],
    ]);
    const session = {
      withTransaction: (work: () => Promise<unknown>) => work(),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const create = jest.fn().mockResolvedValue([]);
    const inventory = new InventoryService(
      { startSession: () => Promise.resolve(session) } as never,
      {
        findOneAndUpdate: () => ({ lean: () => Promise.resolve({}) }),
      } as never,
      {
        exists: () => ({ session: () => Promise.resolve(null) }),
        create,
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findLookupsByNormalizedCodes: () =>
          Promise.resolve([{ productCode: 'IT001', unitOfMeasures: 'KG' }]),
      } as never,
      {} as never,
    );
    const normalize = jest
      .spyOn(inventory, 'normalizeLines')
      .mockResolvedValue([]);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());
    const input = {
      quantities: '{"2":18,"3":8}',
      receivedDates: '{"PO/1":"2026-11-18","PO/2":"2026-11-19"}',
    };
    await inventory.confirmPurchaseOrders('S001', file, input, {
      id: 'u',
      name: 'User',
    });
    expect(normalize).toHaveBeenCalledWith(
      'S001',
      [{ productCode: 'IT001', unitOfMeasures: 'KG', quantity: 18 }],
      true,
      session,
      true,
    );
    expect(create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          reference: 'PO/1',
          occurredAt: new Date('2026-11-18T00:00:00+07:00'),
        }),
        expect.objectContaining({
          reference: 'PO/2',
          occurredAt: new Date('2026-11-19T00:00:00+07:00'),
        }),
      ],
      expect.anything(),
    );
    create.mockClear();
    for (const receivedDates of [
      '{}',
      '{"PO/1":"2026-02-30"}',
      '[]',
      'invalid',
    ]) {
      await expect(
        inventory.confirmPurchaseOrders(
          'S001',
          file,
          { ...input, receivedDates },
          { id: 'u', name: 'User' },
        ),
      ).rejects.toThrow();
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('uses master names and UOM in PO previews and identifies unknown product codes', async () => {
    const workbook = new Workbook();
    workbook.addWorksheet('Sheet1').addRows([
      [
        'Display Name',
        'Order Lines/Product/Product Code',
        'Order Lines/Product',
        'Order Lines/Quantity',
        'Order Lines/Unit of Measure',
        'R',
      ],
      ['PO/1', 'IT001', '[IT001] Excel name', 20, 'PCS', null],
      [null, 'IT002', '[IT002] Unknown Excel name', 1, 'KG', null],
    ]);
    const materials = {
      findLookupsByNormalizedCodes: jest.fn().mockResolvedValue([
        {
          productCode: 'it001',
          name: 'Master product name',
          unitOfMeasures: 'KG',
        },
      ]),
    };
    const inventory = new InventoryService(
      {} as never,
      {
        findOne: () => ({ lean: () => Promise.resolve({ active: true }) }),
      } as never,
      {
        find: () => ({ select: () => ({ lean: () => Promise.resolve([]) }) }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      materials as never,
      {} as never,
    );
    const preview = await inventory.previewPurchaseOrders(
      'S001',
      Buffer.from(await workbook.xlsx.writeBuffer()),
    );
    expect(preview.groups[0].rows.map((row) => row.name)).toEqual([
      'Master product name',
      'Item not found in SPICES master',
    ]);
    expect(preview.groups[0].rows.map((row) => row.unitOfMeasures)).toEqual([
      'KG',
      '-',
    ]);
    expect(materials.findLookupsByNormalizedCodes).toHaveBeenCalledWith([
      'IT001',
      'IT002',
    ]);
  });

  it('reports unsupported transactions as a conflict rather than application maintenance', async () => {
    const session = {
      withTransaction: jest
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('Standalone database'), { code: 20 }),
        ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const connection = { startSession: jest.fn().mockResolvedValue(session) };
    const inventory = new InventoryService(
      connection as unknown as Connection,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      inventory.activate('S001', [], { id: 'user', name: 'User' }),
    ).rejects.toThrow(ConflictException);
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });
});
