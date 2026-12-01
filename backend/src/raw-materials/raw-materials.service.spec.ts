import { RawMaterialsService } from './raw-materials.service';

describe('RawMaterialsService name wildcard search', () => {
  const productCodes = (items: unknown[]) =>
    (items as { productCode: string }[]).map((item) => item.productCode);

  const materials = [
    { name: 'RED BIG', productCode: 'IT001' },
    { name: 'Red  Big', productCode: 'IT002' },
    { name: 'Fresh red extra big chili', productCode: 'IT003' },
    { name: 'Redbig chilli', productCode: 'IT004' },
    { name: 'Big red', productCode: 'IT005' },
    { name: 'Red (big)?', productCode: 'IT006' },
    { name: 'Other', productCode: 'IT-RED-BIG' },
    { name: 'Red big outside catalogue', productCode: 'OTHER' },
  ];

  const makeService = () => {
    type Filter = { name?: RegExp; productCode?: RegExp; $or?: Filter[] };
    const matches = (
      item: (typeof materials)[number],
      filter: Filter,
    ): boolean =>
      (!filter.name || filter.name.test(item.name)) &&
      (!filter.productCode || filter.productCode.test(item.productCode)) &&
      (!filter.$or || filter.$or.some((branch) => matches(item, branch)));
    const sort = jest.fn();
    const model = {
      find: (filter: Filter) => ({
        sort: (order: unknown) => {
          sort(order);
          return {
            skip: (skip: number) => ({
              limit: (limit: number) => ({
                maxTimeMS: jest.fn(),
                lean: () =>
                  Promise.resolve(
                    materials
                      .filter((item) => matches(item, filter))
                      .slice(skip, skip + limit),
                  ),
              }),
            }),
          };
        },
      }),
      countDocuments: (filter: Filter) =>
        Object.assign(
          Promise.resolve(
            materials.filter((item) => matches(item, filter)).length,
          ),
          {
            maxTimeMS: jest.fn(),
          },
        ),
    };
    return {
      sort,
      service: new RawMaterialsService(
        model as never,
        {} as never,
        {} as never,
        {} as never,
      ),
    };
  };

  it.each([
    ['red big', ['IT001', 'IT002', 'IT003', 'IT004', 'IT006']],
    ['  red ** big  ', ['IT001', 'IT002', 'IT003', 'IT004', 'IT006']],
    ['chili', ['IT003']],
    ['chil*li', ['IT004']],
    ['(big)?', ['IT006']],
    ['', materials.slice(0, 7).map((item) => item.productCode)],
    [' ** ', materials.slice(0, 7).map((item) => item.productCode)],
  ])('matches %j against IT names only', async (search, expected) => {
    const { service } = makeService();
    const result = await service.findAll({
      page: 1,
      limit: 10,
      catalog: true,
      search,
      searchMode: 'name-wildcard',
    });
    expect(productCodes(result.items)).toEqual(expected);
  });

  it('returns all wildcard results across pages in a stable order', async () => {
    const { service, sort } = makeService();
    const pages = await Promise.all(
      [1, 2, 3].map((page) =>
        service.findAll({
          page,
          limit: 2,
          catalog: true,
          search: 'red big',
          searchMode: 'name-wildcard',
        }),
      ),
    );
    pages.forEach((result, index) => {
      expect(result).toMatchObject({
        page: index + 1,
        total: 5,
        totalPages: 3,
      });
    });
    expect(pages.flatMap((result) => productCodes(result.items))).toEqual([
      'IT001',
      'IT002',
      'IT003',
      'IT004',
      'IT006',
    ]);
    expect(sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
  });

  it('preserves literal name and product code search when no mode is set', async () => {
    const { service, sort } = makeService();
    const query = { page: 1, limit: 10, catalog: true };
    const name = await service.findAll({ ...query, search: 'red big' });
    const code = await service.findAll({ ...query, search: 'red-big' });
    const literal = await service.findAll({ ...query, search: 'red*big' });
    expect(productCodes(name.items)).toEqual(['IT001']);
    expect(productCodes(code.items)).toEqual(['IT-RED-BIG']);
    expect(literal.total).toBe(0);
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
  });
});

describe('RawMaterialsService specific conversions', () => {
  const makeService = (rawMaterials: unknown[]) => {
    const lean = jest.fn().mockResolvedValue(rawMaterials);
    const select = jest.fn().mockReturnValue({ lean });
    const rawMaterialModel = {
      find: jest.fn().mockReturnValue({ select }),
      bulkWrite: jest
        .fn()
        .mockResolvedValue({ modifiedCount: rawMaterials.length }),
    };
    const service = new RawMaterialsService(
      rawMaterialModel as never,
      {} as never,
      {} as never,
      {} as never,
    );

    return { rawMaterialModel, service };
  };

  it('adds a bulk rule without removing existing or legacy rules', async () => {
    const { rawMaterialModel, service } = makeService([
      {
        _id: 'raw-a',
        unitOfMeasures: 'GAL',
        baseUnitOfMeasures: 'ML',
        conversionFactor: 2200,
        specificConversions: [
          {
            prodUomCode: 'GR',
            srUomCode: 'KG',
            conversionFactor: 1000,
          },
        ],
      },
    ]);

    const result = await service.bulkUpdateSpecificConversions({
      rawMaterialIds: ['raw-a'],
      unitOfMeasures: 'L',
      baseUnitOfMeasures: 'GR',
      conversionFactor: 850,
    });

    const findCalls = rawMaterialModel.find.mock.calls as unknown as Array<
      [
        {
          _id: { $in: string[] };
        },
      ]
    >;
    expect(findCalls[0][0]).toEqual({ _id: { $in: ['raw-a'] } });
    expect(rawMaterialModel.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: {
            filter: { _id: 'raw-a' },
            update: {
              $set: {
                specificConversions: [
                  {
                    prodUomCode: 'GR',
                    srUomCode: 'KG',
                    conversionFactor: 1000,
                  },
                  {
                    prodUomCode: 'ML',
                    srUomCode: 'GAL',
                    conversionFactor: 2200,
                  },
                  {
                    prodUomCode: 'GR',
                    srUomCode: 'L',
                    conversionFactor: 850,
                  },
                ],
              },
              $unset: { baseUnitOfMeasures: 1, conversionFactor: 1 },
            },
          },
        },
      ],
      { ordered: false },
    );
    expect(result).toEqual({
      requestedCount: 1,
      matchedCount: 1,
      modifiedCount: 1,
    });
  });

  it('replaces an existing rule with the same production and SR units', async () => {
    const { rawMaterialModel, service } = makeService([
      {
        _id: 'raw-b',
        unitOfMeasures: 'L',
        specificConversions: [
          {
            prodUomCode: 'gr',
            srUomCode: 'l',
            conversionFactor: 800,
          },
        ],
      },
    ]);

    await service.bulkUpdateSpecificConversions({
      rawMaterialIds: ['raw-b'],
      unitOfMeasures: 'L',
      baseUnitOfMeasures: 'GR',
      conversionFactor: 850,
    });

    const calls = rawMaterialModel.bulkWrite.mock.calls as unknown as Array<
      [
        Array<{
          updateOne: {
            update: { $set: { specificConversions: unknown[] } };
          };
        }>,
      ]
    >;
    expect(calls[0][0][0].updateOne.update.$set.specificConversions).toEqual([
      {
        prodUomCode: 'GR',
        srUomCode: 'L',
        conversionFactor: 850,
      },
    ]);
  });
});

describe('RawMaterialsService price updates', () => {
  const existingRawMaterial = {
    _id: 'raw-chicken',
    productCode: 'IT00900_N',
    productCodeNormalized: 'it00900_n',
    name: 'Chicken Breast',
    unitOfMeasures: 'KG (KG)',
  };

  const makePriceService = (vendorPrices: unknown[] = []) => {
    const rawLean = jest.fn().mockResolvedValue([existingRawMaterial]);
    const rawSelect = jest.fn().mockReturnValue({ lean: rawLean });
    const rawMaterialModel = {
      find: jest.fn().mockReturnValue({ select: rawSelect }),
      bulkWrite: jest
        .fn()
        .mockResolvedValue({ matchedCount: 1, modifiedCount: 1 }),
    };
    const vendorLean = jest.fn().mockResolvedValue(vendorPrices);
    const vendorSelect = jest.fn().mockReturnValue({ lean: vendorLean });
    const rawMaterialVendorPriceModel = {
      find: jest.fn().mockReturnValue({ select: vendorSelect }),
      bulkWrite: jest.fn().mockResolvedValue({
        matchedCount: vendorPrices.length ? 1 : 0,
        modifiedCount: vendorPrices.length ? 1 : 0,
        upsertedCount: vendorPrices.length ? 0 : 1,
        deletedCount: Math.max(vendorPrices.length - 1, 0),
      }),
    };
    const service = new RawMaterialsService(
      rawMaterialModel as never,
      rawMaterialVendorPriceModel as never,
      {} as never,
      {} as never,
    );

    return { rawMaterialModel, rawMaterialVendorPriceModel, service };
  };

  it('keeps raw material imports create-only and preserves quantity prices', async () => {
    const rawMaterialModel = {
      bulkWrite: jest.fn().mockResolvedValue({
        matchedCount: 1,
        modifiedCount: 0,
        upsertedCount: 0,
      }),
    };
    const service = new RawMaterialsService(
      rawMaterialModel as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.bulkUpsertByProductCode([
      {
        productCode: 'IT00786_N',
        name: 'Kemangi',
        unitOfMeasures: 'KG (KG)',
        price: 7000,
        priceQuantity: 0.1,
      },
    ]);

    expect(rawMaterialModel.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: {
            filter: { productCodeNormalized: 'it00786_n' },
            update: {
              $setOnInsert: {
                productCode: 'IT00786_N',
                productCodeNormalized: 'it00786_n',
                name: 'Kemangi',
                unitOfMeasures: 'KG (KG)',
                price: 7000,
              },
            },
            upsert: true,
          },
        },
      ],
      { ordered: false },
    );
  });

  it('adds NO VENDOR site prices for legacy materials and updates them when a price becomes available', async () => {
    const { rawMaterialVendorPriceModel, service } = makePriceService();
    for (const price of [0, 12000]) {
      await service.bulkUpdatePricesByProductCode([
        {
          productCode: 'IT00900_N',
          site: 'Site A',
          vendor: 'NO VENDOR',
          price,
        },
      ]);
      const calls = rawMaterialVendorPriceModel.bulkWrite.mock
        .calls as unknown as Array<
        [
          Array<{
            updateOne: {
              filter: Record<string, unknown>;
              update: { $set: Record<string, unknown> };
              upsert?: boolean;
            };
          }>,
          { ordered: boolean },
        ]
      >;
      expect(calls.at(-1)?.[0][0].updateOne).toMatchObject({
        filter: { siteNormalized: 'sitea', vendorNormalized: 'no vendor' },
        update: { $set: { vendor: 'NO VENDOR', price } },
        upsert: true,
      });
      expect(calls.at(-1)?.[1]).toEqual({ ordered: false });
    }
  });

  it('preserves legacy master price updates', async () => {
    const { rawMaterialModel, rawMaterialVendorPriceModel, service } =
      makePriceService();

    const result = await service.bulkUpdatePricesByProductCode([
      { productCode: 'IT00900_N', price: 42500 },
    ]);

    expect(rawMaterialModel.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: {
            filter: { productCodeNormalized: 'it00900_n' },
            update: { $set: { price: 42500 } },
          },
        },
      ],
      { ordered: false },
    );
    expect(rawMaterialVendorPriceModel.bulkWrite).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      mode: 'master',
      matchedCount: 1,
      modifiedCount: 1,
      vendorPriceUniqueCount: 0,
    });
  });

  it('replaces a lower current vendor price and removes stale duplicates', async () => {
    const previousVendorPrices = [
      {
        _id: 'japfa-current',
        productCodeNormalized: 'it00900_n',
        siteNormalized: 'sitea',
        vendorNormalized: 'japfa food indonesia pt',
        currencyNormalized: 'idr',
        unitOfMeasuresNormalized: 'kg (kg)',
        price: 50000,
        updatedAt: new Date('2026-07-01'),
      },
      {
        _id: 'japfa-stale',
        productCodeNormalized: 'it00900_n',
        siteNormalized: 'site a',
        vendorNormalized: 'japfa food indonesia pt',
        currencyNormalized: 'idr',
        unitOfMeasuresNormalized: 'kg',
        price: 50000,
        updatedAt: new Date('2026-06-01'),
      },
    ];
    const { rawMaterialModel, rawMaterialVendorPriceModel, service } =
      makePriceService(previousVendorPrices);

    const result = await service.bulkUpdatePricesByProductCode([
      {
        productCode: 'IT00900_N',
        name: 'Chicken Breast',
        site: 'Site A',
        vendor: 'JAPFA FOOD INDONESIA PT',
        currency: 'IDR',
        unitOfMeasures: 'KG (KG)',
        priceQuantity: 1,
        price: 42500,
      },
    ]);

    expect(rawMaterialModel.bulkWrite).not.toHaveBeenCalled();
    const vendorCalls = rawMaterialVendorPriceModel.bulkWrite.mock
      .calls as unknown as Array<
      [
        Array<{
          updateOne?: {
            filter: { _id: string };
            update: { $set: Record<string, unknown> };
          };
          deleteMany?: { filter: { _id: { $in: string[] } } };
        }>,
        { ordered: boolean },
      ]
    >;
    const [vendorOperations, vendorOptions] = vendorCalls[0];
    const updateOperation = vendorOperations.find(
      (operation) => operation.updateOne,
    );
    const deleteOperation = vendorOperations.find(
      (operation) => operation.deleteMany,
    );
    expect(vendorOptions).toEqual({ ordered: false });
    expect(updateOperation?.updateOne?.filter).toEqual({
      _id: 'japfa-current',
    });
    expect(updateOperation?.updateOne?.update.$set).toMatchObject({
      price: 42500,
      priceQuantity: 1,
    });
    expect(deleteOperation?.deleteMany).toEqual({
      filter: { _id: { $in: ['japfa-stale'] } },
    });
    expect(result).toMatchObject({
      mode: 'vendor',
      vendorPriceMatchedCount: 1,
      vendorPriceModifiedCount: 1,
      vendorPriceUpsertedCount: 0,
      vendorPriceDuplicateRemovedCount: 1,
    });
  });

  it.each(['MICHELIN', 'MULTI STRADA ARAH SARANA'])(
    'keeps SO Kitchen prices intact when importing the same product and vendor for %s',
    async (targetSite) => {
      const fields = {
        productCodeNormalized: 'it00900_n',
        vendorNormalized: 'shared vendor',
        currencyNormalized: 'idr',
        unitOfMeasuresNormalized: 'kg (kg)',
      };
      const { rawMaterialModel, rawMaterialVendorPriceModel, service } =
        makePriceService([
          {
            ...fields,
            _id: 'sokitchen-price',
            siteNormalized: 'sokitchen',
            price: 50000,
          },
          {
            ...fields,
            _id: 'target-price',
            siteNormalized: targetSite.toLowerCase().replace(/[^a-z0-9]/g, ''),
            price: 40000,
          },
        ]);
      await service.bulkUpdatePricesByProductCode([
        {
          productCode: 'IT00900_N',
          site: targetSite,
          vendor: 'Shared Vendor',
          currency: 'IDR',
          unitOfMeasures: 'KG (KG)',
          price: 42500,
        },
      ]);
      expect(rawMaterialModel.bulkWrite).not.toHaveBeenCalled();
      const calls = rawMaterialVendorPriceModel.bulkWrite.mock
        .calls as unknown as Array<
        [
          Array<{
            updateOne: {
              filter: { _id: string };
              update: { $set: Record<string, unknown> };
            };
          }>,
        ]
      >;
      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toHaveLength(1);
      expect(calls[0][0][0].updateOne.filter).toEqual({ _id: 'target-price' });
      expect(calls[0][0][0].updateOne.update.$set).toMatchObject({
        site: targetSite,
        price: 42500,
      });
    },
  );

  it('chooses the closest non-future start date before comparing price', async () => {
    const formatDate = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    const { rawMaterialVendorPriceModel, service } = makePriceService();

    await service.bulkUpdatePricesByProductCode([
      {
        productCode: 'IT00900_N',
        site: 'SO Kitchen',
        vendor: 'PT Belitang Panen Raya',
        currency: 'IDR',
        unitOfMeasures: 'BAG_20 (KG)',
        startDate: formatDate(-49),
        price: 300000,
      },
      {
        productCode: 'IT00900_N',
        site: 'SO Kitchen',
        vendor: 'PT Belitang Panen Raya',
        currency: 'IDR',
        unitOfMeasures: 'BAG_20 (KG)',
        startDate: formatDate(-5),
        price: 310000,
      },
      {
        productCode: 'IT00900_N',
        site: 'SO Kitchen',
        vendor: 'PT Belitang Panen Raya',
        currency: 'IDR',
        unitOfMeasures: 'BAG_20 (KG)',
        startDate: formatDate(12),
        price: 320000,
      },
    ]);

    const vendorOperations = rawMaterialVendorPriceModel.bulkWrite.mock
      .calls[0][0] as Array<{
      updateOne?: { update: { $set: Record<string, unknown> } };
    }>;
    const updateOperation = vendorOperations.find(
      (operation) => operation.updateOne,
    );
    expect(updateOperation?.updateOne?.update.$set).toMatchObject({
      price: 310000,
      startDate: formatDate(-5),
    });
  });

  it('adds a new vendor only when its raw material already exists', async () => {
    const { rawMaterialVendorPriceModel, service } = makePriceService();

    const result = await service.bulkUpdatePricesByProductCode([
      {
        productCode: 'IT00900_N',
        site: 'Site A',
        vendor: 'TENARD JAYA CV',
        currency: 'IDR',
        unitOfMeasures: 'KG (KG)',
        price: 44000,
      },
    ]);

    expect(rawMaterialVendorPriceModel.bulkWrite).toHaveBeenCalled();
    expect(result).toMatchObject({
      mode: 'vendor',
      matchedProductCount: 1,
      vendorPriceUpsertedCount: 1,
      notFoundCount: 0,
    });
  });

  it('keeps quantity-based vendor prices without creating missing materials', async () => {
    const { rawMaterialModel, rawMaterialVendorPriceModel, service } =
      makePriceService();
    rawMaterialModel.find.mockReturnValueOnce({
      select: jest
        .fn()
        .mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
    });

    const result = await service.bulkUpdatePricesByProductCode([
      {
        productCode: 'NEW-001',
        site: 'Site A',
        vendor: 'Vendor A',
        unitOfMeasures: 'KG',
        priceQuantity: 0.1,
        price: 7000,
      },
    ]);

    expect(rawMaterialModel.bulkWrite).not.toHaveBeenCalled();
    expect(rawMaterialVendorPriceModel.bulkWrite).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      mode: 'vendor',
      notFoundCount: 1,
      notFoundRowCount: 1,
      notFoundProductCodes: ['NEW-001'],
      priceQuantityAdjustedCount: 1,
    });
  });

  it('returns only the latest vendor option for a requested site', async () => {
    const records = [
      {
        _id: 'japfa-old',
        productCode: 'IT00900_N',
        productCodeNormalized: 'it00900_n',
        name: 'Chicken Breast',
        unitOfMeasures: 'KG',
        unitOfMeasuresNormalized: 'kg',
        site: 'Site A',
        siteNormalized: 'sitea',
        vendor: 'JAPFA FOOD INDONESIA PT',
        vendorNormalized: 'japfa food indonesia pt',
        price: 50000,
        updatedAt: new Date('2026-07-01'),
      },
      {
        _id: 'japfa-new',
        productCode: 'IT00900_N',
        productCodeNormalized: 'it00900_n',
        name: 'Chicken Breast',
        unitOfMeasures: 'KG (KG)',
        unitOfMeasuresNormalized: 'kg (kg)',
        site: 'SITE-A',
        siteNormalized: 'sitea',
        vendor: 'JAPFA FOOD INDONESIA PT',
        vendorNormalized: 'japfa food indonesia pt',
        price: 42500,
        updatedAt: new Date('2026-07-20'),
      },
    ];
    const lean = jest.fn().mockResolvedValue(records);
    const limit = jest.fn().mockReturnValue({ lean });
    const sort = jest.fn().mockReturnValue({ limit });
    const vendorModel = { find: jest.fn().mockReturnValue({ sort }) };
    const sites = {
      findSummariesByCodes: jest.fn().mockResolvedValue(new Map()),
      findMaterialSourceSites: jest.fn().mockResolvedValue([]),
    };
    const service = new RawMaterialsService(
      {} as never,
      vendorModel as never,
      {} as never,
      sites as never,
    );

    const result = await service.findVendorPrices({
      productCode: 'IT00900_N',
      site: 'Site A',
    });

    expect(result).toEqual([records[1]]);
  });
});
