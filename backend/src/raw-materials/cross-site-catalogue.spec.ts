import { RawMaterialsService } from './raw-materials.service';

describe('Shared IT catalogue', () => {
  it('updates a site price with a blank vendor without changing the global master price', async () => {
    const master = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: 'product',
              productCode: 'IT002_N',
              productCodeNormalized: 'it002_n',
              name: 'Shared product',
              unitOfMeasures: 'KG',
            },
          ]),
        }),
      }),
      bulkWrite: jest.fn(),
    };
    const prices = {
      find: jest.fn().mockReturnValue({
        select: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      }),
      bulkWrite: jest.fn().mockResolvedValue({ upsertedCount: 1 }),
    };
    const service = new RawMaterialsService(
      master as never,
      prices as never,
      {} as never,
      {} as never,
    );
    const result = await service.bulkUpdatePricesByProductCode([
      { productCode: 'IT002_N', site: 'SOKIT', price: 15000 },
    ]);
    expect(result).toMatchObject({
      mode: 'vendor',
      vendorPriceUpsertedCount: 1,
    });
    expect(master.bulkWrite).not.toHaveBeenCalled();
    const calls = prices.bulkWrite.mock.calls as unknown as Array<
      [Array<{ updateOne: { update: { $set: Record<string, unknown> } } }>]
    >;
    expect(calls[0][0][0].updateOne.update.$set).toMatchObject({
      site: 'SOKIT',
      price: 15000,
      vendor: 'NO VENDOR',
    });
  });

  it('lists products with no local price without exposing a foreign price or vendor', async () => {
    const material = {
      _id: 'product',
      productCode: 'IT002_N',
      productCodeNormalized: 'it002_n',
      name: 'Shared product',
      unitOfMeasures: 'KG',
      price: 99999,
      vendor: 'Foreign vendor',
    };
    const unpriced = {
      ...material,
      _id: 'unpriced',
      productCode: 'IT003_N',
      productCodeNormalized: 'it003_n',
    };
    const groupedPrices = {
      option: jest.fn().mockReturnThis(),
      exec: jest
        .fn()
        .mockResolvedValue([{ _id: { code: 'it002_n', unit: 'kg' } }]),
    };
    const query = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      maxTimeMS: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([material]),
    };
    const model = {
      find: jest.fn().mockReturnValue(query),
      countDocuments: jest
        .fn()
        .mockImplementation((filter: { name?: RegExp; $or?: unknown[] }) =>
          Object.assign(Promise.resolve(filter.name && !filter.$or ? 3 : 1), {
            maxTimeMS: jest.fn().mockResolvedValue(1),
          }),
        ),
    };
    const priceQuery = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    const prices = {
      aggregate: jest.fn().mockReturnValue(groupedPrices),
      find: jest.fn().mockReturnValue(priceQuery),
    };
    const sites = {
      findSummariesByCodes: jest
        .fn()
        .mockResolvedValue(
          new Map([['SOKIT', { code: 'SOKIT', name: 'Sokit Site' }]]),
        ),
    };
    const service = new RawMaterialsService(
      model as never,
      prices as never,
      {} as never,
      sites as never,
    );
    const result = await service.findAll({
      page: 1,
      limit: 20,
      site: 'SOKIT',
      catalog: true,
    });
    expect(model.find).toHaveBeenCalledWith({ productCode: /^IT/i });
    const priceCalls: unknown = prices.find.mock.calls;
    const [priceFilter] = (priceCalls as Array<[unknown]>)[0];
    expect(priceFilter).toMatchObject({
      productCodeNormalized: { $in: ['it002_n'] },
      price: { $gt: 0 },
    });
    expect(
      (priceFilter as { siteNormalized: { $in: string[] } }).siteNormalized.$in,
    ).toContain('sokit');
    expect(result.items[0]).toMatchObject({
      productCode: 'IT002_N',
      name: 'Shared product',
      price: 0,
      sitePrice: 0,
      hasPrice: false,
    });
    expect(result.items[0]).not.toHaveProperty('vendor');
    priceQuery.lean.mockResolvedValueOnce([
      {
        productCodeNormalized: 'it002_n',
        unitOfMeasuresNormalized: 'kg',
        siteNormalized: 'sokit',
        price: 15000,
      },
      {
        productCodeNormalized: 'it002_n',
        unitOfMeasuresNormalized: 'kg',
        siteNormalized: 'sokit',
        price: 18000,
      },
      {
        productCodeNormalized: 'it002_n',
        unitOfMeasuresNormalized: 'ltr',
        siteNormalized: 'sokit',
        price: 99999,
      },
    ]);
    query.lean
      .mockResolvedValueOnce([material])
      .mockResolvedValueOnce([unpriced])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          ...unpriced,
          _id: 'another',
          productCode: 'IT004_N',
          productCodeNormalized: 'it004_n',
        },
      ]);
    const wildcardQuery = {
      site: 'SOKIT',
      catalog: true,
      search: 'shared*product',
      searchMode: 'name-wildcard' as const,
    };
    const pricedResult = await service.findAll({
      ...wildcardQuery,
      page: 1,
      limit: 2,
    });
    const secondPage = await service.findAll({
      ...wildcardQuery,
      page: 2,
      limit: 2,
    });
    expect(prices.aggregate).toHaveBeenCalledWith([
      {
        $match: {
          siteNormalized: { $in: ['sokit', 'sokitsite', 'sokit site'] },
          price: { $gt: 0 },
        },
      },
      {
        $group: {
          _id: {
            code: '$productCodeNormalized',
            unit: '$unitOfMeasuresNormalized',
          },
        },
      },
    ]);
    const pricedConditions = [
      {
        productCodeNormalized: { $in: ['it002_n'] },
        unitOfMeasures: /^\s*kg\s*$/i,
      },
    ];
    expect(model.find).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ $or: pricedConditions }),
    );
    expect(model.find).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ $nor: pricedConditions }),
    );
    expect(query.skip.mock.calls).toEqual([[0], [0], [0], [2], [1]]);
    expect(query.limit.mock.calls).toEqual([[20], [2], [1], [2], [2]]);
    expect(pricedResult.items).toHaveLength(2);
    expect(pricedResult.items[1]).toMatchObject({ hasPrice: false });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]).toMatchObject({
      productCode: 'IT004_N',
      hasPrice: false,
    });
    expect(pricedResult.items[0]).toMatchObject({
      hasPrice: true,
      sitePrice: 18000,
      price: 0,
    });
  });

  it('uses reference site priority for corporate catalogue prices', async () => {
    const material = {
      _id: 'product',
      productCode: 'IT002_N',
      productCodeNormalized: 'it002_n',
      name: 'Shared product',
      unitOfMeasures: 'KG',
    };
    const query = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([material]),
    };
    const model = {
      find: jest.fn().mockReturnValue(query),
      countDocuments: jest.fn().mockResolvedValue(1),
    };
    const priceQuery = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        {
          productCodeNormalized: 'it002_n',
          unitOfMeasuresNormalized: 'kg',
          siteNormalized: 'b',
          price: 30000,
        },
        {
          productCodeNormalized: 'it002_n',
          unitOfMeasuresNormalized: 'kg',
          siteNormalized: 'a',
          price: 20000,
        },
      ]),
    };
    const prices = { find: jest.fn().mockReturnValue(priceQuery) };
    const sites = {
      findMaterialSourceSites: jest.fn().mockResolvedValue([
        { code: 'A', name: 'Reference A' },
        { code: 'B', name: 'Reference B' },
      ]),
    };
    const service = new RawMaterialsService(
      model as never,
      prices as never,
      {} as never,
      sites as never,
    );
    const input = {
      page: 1,
      limit: 20,
      site: 'CORP',
      catalog: true,
      useReferencePrices: true,
    };
    const result = await service.findAll(input);
    expect(sites.findMaterialSourceSites).toHaveBeenCalledWith('CORP');
    expect(result.items[0]).toMatchObject({ sitePrice: 20000, hasPrice: true });

    priceQuery.lean.mockResolvedValueOnce([
      {
        productCodeNormalized: 'it002_n',
        unitOfMeasuresNormalized: 'kg',
        siteNormalized: 'b',
        price: 30000,
      },
    ]);
    const fallbackResult = await service.findAll(input);
    expect(fallbackResult.items[0]).toMatchObject({
      sitePrice: 30000,
      hasPrice: true,
    });
  });

  it('keeps operational prices at the target site even when corporate reference sites are configured', async () => {
    const query = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    const prices = { find: jest.fn().mockReturnValue(query) };
    const sites = {
      findSummariesByCodes: jest
        .fn()
        .mockResolvedValue(
          new Map([['SOKIT', { code: 'SOKIT', name: 'Sokit Site' }]]),
        ),
      findMaterialSourceSites: jest.fn(),
    };
    const service = new RawMaterialsService(
      {} as never,
      prices as never,
      {} as never,
      sites as never,
    );
    await service.findVendorPrices({
      productCode: 'IT002_N',
      site: 'SOKIT',
      ownSiteOnly: true,
    });
    expect(sites.findMaterialSourceSites).not.toHaveBeenCalled();
    const calls = prices.find.mock.calls as unknown as Array<
      [{ productCodeNormalized: string; siteNormalized: { $in: string[] } }]
    >;
    const filter = calls[0][0];
    expect(filter.productCodeNormalized).toBe('it002_n');
    expect(filter.siteNormalized.$in).toContain('sokit');
    expect(filter.siteNormalized.$in).not.toContain('donggi');
  });
});
