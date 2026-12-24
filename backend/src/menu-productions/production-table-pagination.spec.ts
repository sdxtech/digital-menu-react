import { Types, type PipelineStage } from 'mongoose';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MenuProductionsService } from './menu-productions.service';
import {
  productionBatchPagePipeline,
  type ProductionBatchPage,
} from './production-batch-page';
import { ListMenuProductionsQueryDto } from './dto/list-menu-productions.query.dto';

describe('Production table pagination', () => {
  it('filters batch statuses before pagination, totals, and export summaries', async () => {
    for (const summaryOnly of [false, true]) {
      const pipeline = productionBatchPagePipeline({}, {
        view: 'records', batchStatus: 'requested', page: 2, limit: 10, summaryOnly,
      });
      const matchIndex = pipeline.findIndex(stage => '$match' in stage &&
        JSON.stringify(stage).includes('"batchStatus":"requested"'));
      const facetIndex = pipeline.findIndex(stage => '$facet' in stage);
      expect(matchIndex).toBeGreaterThan(0);
      expect(matchIndex).toBeLessThan(facetIndex);
    }
    const invalid = plainToInstance(ListMenuProductionsQueryDto, { batchStatus: 'unknown' });
    expect((await validate(invalid)).some(error => error.property === 'batchStatus')).toBe(true);
    const valid = plainToInstance(ListMenuProductionsQueryDto, { batchStatus: 'finance-review' });
    expect(await validate(valid)).toEqual([]);
  });
  const recipeId = new Types.ObjectId();
  const ids = [new Types.ObjectId(), new Types.ObjectId()];
  const menus = ids.map((_id) => ({
    _id,
    site: 'SITE-A',
    productionDate: '2026-10-01',
    productionCode: 'MPR001',
    recipeId: String(recipeId),
    menuName: 'Rice',
    portion: 10,
    approvalStatus: 'approved',
    storeRequestStatus: 'requested',
  }));
  const setup = (
    pageItems = [
      { _id: { site: 'SITE-A', date: '2026-10-01', code: 'MPR001' }, ids },
    ],
  ) => {
    const model = {
      aggregate: jest
        .fn<Promise<ProductionBatchPage[]>, [PipelineStage[]]>()
        .mockResolvedValue([
          {
            items: pageItems,
            total: [{ count: 5000 }],
            clients: [{ _id: 'KTB' }],
          },
        ]),
      find: jest.fn().mockReturnValue({
        sort: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(menus) }),
      }),
    };
    const recipes = {
      find: jest.fn().mockReturnValue({
        lean: jest
          .fn()
          .mockResolvedValue([
            { _id: recipeId, name: 'Rice', portionSize: 1, ingredients: [] },
          ]),
      }),
    };
    const service = new MenuProductionsService(
      model as never,
      {} as never,
      recipes as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findVendorPrices: jest.fn().mockResolvedValue([]),
        findLookupsByNormalizedCodes: jest.fn().mockResolvedValue([]),
      } as never,
    );
    return { model, recipes, service };
  };

  it('loads complete batches on the selected page and only the recipes referenced by those menus', async () => {
    const { model, recipes, service } = setup();
    const result = await service.buildStoreRequestGroups(
      { page: 2, limit: 10, view: 'records' },
      'SITE-A',
    );
    expect(result.total).toBe(5000);
    expect(result.clients).toEqual(['KTB']);
    expect(result.items[0].items).toHaveLength(2);
    expect(model.find).toHaveBeenCalledTimes(1);
    expect(model.find).toHaveBeenCalledWith({
      $and: [
        expect.objectContaining({ $and: [{ site: 'SITE-A' }] }),
        { _id: { $in: ids } },
      ],
    });
    expect(recipes.find).toHaveBeenCalledTimes(1);
    expect(recipes.find).toHaveBeenCalledWith({
      _id: { $in: [String(recipeId)] },
    });
    const pipeline = model.aggregate.mock.calls[0][0];
    const facet = pipeline.find(
      (stage): stage is PipelineStage.Facet => '$facet' in stage,
    );
    expect(facet?.$facet.items).toEqual(
      expect.arrayContaining([{ $skip: 10 }, { $limit: 10 }]),
    );
  });

  it('keeps name fallback and the earliest recipe version for legacy menus without recipe ids', async () => {
    const { model, recipes, service } = setup();
    model.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest
          .fn()
          .mockResolvedValue([
            { ...menus[0], recipeId: undefined, menuName: ' Rice ' },
          ]),
      }),
    });
    recipes.find.mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([]) });
    recipes.find.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          name: 'Rice',
          version: 2,
          recipeCode: 'RICE-V2',
          portionSize: 1,
          ingredients: [],
        },
        {
          _id: new Types.ObjectId(),
          name: 'Rice',
          version: 1,
          recipeCode: 'RICE-V1',
          portionSize: 1,
          ingredients: [],
        },
      ]),
    });
    const result = await service.buildStoreRequestGroups(
      { page: 1, limit: 10, view: 'approval' },
      'SITE-A',
    );
    expect(result.items[0].items[0].recipeCode).toBe('RICE-V1');
    expect(recipes.find).toHaveBeenNthCalledWith(1, { _id: { $in: [] } });
    expect(recipes.find).toHaveBeenNthCalledWith(2, {
      $or: [{ name: /^\s*Rice\s*$/i }],
    });
  });

  it('does not hydrate menus or recipes for an empty page', async () => {
    const { model, recipes, service } = setup([]);
    const result = await service.buildStoreRequestGroups(
      { page: 999, limit: 10, view: 'approval' },
      'SITE-A',
      '507f1f77bcf86cd799439011',
      true,
    );
    expect(result.items).toEqual([]);
    expect(model.find).not.toHaveBeenCalled();
    expect(recipes.find).not.toHaveBeenCalled();
    const pipeline = model.aggregate.mock.calls[0][0];
    const scopedFilter = (pipeline[0] as PipelineStage.Match).$match as Record<
      string,
      unknown
    >;
    expect(scopedFilter.$and).toContainEqual({ site: 'SITE-A' });
    expect(JSON.stringify(scopedFilter)).toContain('507f1f77bcf86cd799439011');
  });

  it('prepares export options without loading menus, users, or recipes', async () => {
    const { model, recipes, service } = setup();
    const result = await service.buildStoreRequestGroups(
      { view: 'records-all', summaryOnly: true },
      'SITE-A',
    );
    expect(result).toEqual({ items: [], total: 5000, clients: ['KTB'] });
    expect(model.find).not.toHaveBeenCalled();
    expect(recipes.find).not.toHaveBeenCalled();
    const pipeline = model.aggregate.mock.calls[0][0];
    const grouping = pipeline.find((stage) => '$group' in stage);
    expect(grouping).not.toHaveProperty('$group.ids');
    expect(grouping).not.toHaveProperty('$group.salesComplete');
  });

  it('loads completed and cancelled history together within the requested site', async () => {
    const { model, service } = setup();
    await service.buildStoreRequestGroups(
      { view: 'history', page: 1, limit: 10, approvalStatus: 'approved' },
      'SITE-A',
    );
    expect(model.aggregate.mock.calls[0][0][0]).toEqual({
      $match: {
        isDraft: { $ne: true },
        $and: [{ site: 'SITE-A' }],
        storeRequestStatus: { $in: ['fulfilled', 'cancelled'] },
      },
    });
    expect(model.find).toHaveBeenCalledTimes(1);
  });

  it('paginates store requests without applying progress-only status selection', () => {
    const pipeline = productionBatchPagePipeline(
      {},
      { view: 'requests', page: 2, limit: 10 },
    );
    const facet = pipeline.find(
      (stage): stage is PipelineStage.Facet => '$facet' in stage,
    );
    expect(facet?.$facet.items).toContainEqual({ $skip: 10 });
    expect(pipeline.filter((stage) => '$match' in stage)).toHaveLength(1);
  });

  it('loads all menus of Quick View batches and counts the same date matches before pagination', async () => {
    const query = plainToInstance(ListMenuProductionsQueryDto, {
      view: 'storekeeper-quick-view',
      storeRequestStatus: 'requested',
      approvalStatus: 'approved',
      page: '2',
      limit: '10',
      createdFrom: '2026-10-01',
      createdBefore: '2026-10-02T00:00:00.000Z',
      dateSort: 'created-desc',
    });
    expect(await validate(query)).toEqual([]);

    const { model, service } = setup();
    const result = await service.buildStoreRequestGroups(query, 'SITE-A');
    expect(result.items[0].items).toHaveLength(2);
    expect(result.total).toBe(5000);
    const pipeline = model.aggregate.mock.calls[0][0];
    expect(pipeline[0]).toEqual({
      $match: {
        isDraft: { $ne: true },
        $and: [{ site: 'SITE-A' }],
        storeRequestStatus: 'requested',
      },
    });
    const facet = pipeline.find(
      (stage): stage is PipelineStage.Facet => '$facet' in stage,
    );
    const selection = { $match: { hasMatchingCreatedDate: 1 } };
    expect(facet?.$facet.items).toEqual([
      selection,
      {
        $sort: {
          createdAt: -1,
          '_id.date': 1,
          productionCode: 1,
          '_id.code': 1,
          '_id.site': 1,
        },
      },
      { $skip: 10 },
      { $limit: 10 },
      { $project: { ids: 1 } },
    ]);
    expect(facet?.$facet.total).toEqual([selection, { $count: 'count' }]);
  });

  it('keeps legacy reads free of production-code backfill queries', async () => {
    const { model, service } = setup();
    const result = await service.buildStoreRequestGroups({}, 'SITE-A');
    expect(result.items).toHaveLength(1);
    expect(model.find).toHaveBeenCalledTimes(1);
    expect(model.find).toHaveBeenCalledWith({
      isDraft: { $ne: true },
      $and: [{ site: 'SITE-A' }],
    });
  });

  it('keeps production ingredients, quantities and costs from their snapshot after the recipe changes', async () => {
    const { model, recipes, service } = setup();
    model.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            ...menus[0],
            portion: 10,
            estimatedTotalCost: 100,
            recipeSnapshot: {
              portionSize: 1,
              ingredients: [
                {
                  productCode: 'IT001',
                  name: 'Original',
                  unitOfMeasures: 'KG',
                  qty: 2,
                  priceUom: 5,
                },
              ],
            },
            ingredientVendors: [
              {
                ingredientIndex: 0,
                productCode: 'IT001',
                name: 'Original',
                unitOfMeasures: 'KG',
                price: 5,
                ingredientCost: 100,
              },
            ],
          },
        ]),
      }),
    });
    recipes.find.mockReturnValue({
      lean: jest.fn().mockResolvedValue([
        {
          _id: recipeId,
          portionSize: 50,
          ingredients: [
            {
              productCode: 'IT001',
              name: 'Changed',
              unitOfMeasures: 'BOX',
              qty: 99,
              priceUom: 99999,
            },
          ],
        },
      ]),
    });
    const result = await service.buildStoreRequestGroups(
      { page: 1, limit: 10, view: 'records' },
      'SITE-A',
    );
    expect(result.items[0].items[0]).toMatchObject({
      estimatedCost: 100,
      ingredients: [
        {
          name: 'Original',
          unitOfMeasures: 'KG',
          qty: 20,
          price: 5,
          ingredientCost: 100,
        },
      ],
    });
  });

  it('paginates chef drafts without dropping other menus in the selected batch', async () => {
    const { model, service } = setup();
    model.find.mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([]) });
    const result = await service.findDrafts('chef-id', 'SITE-A', false, {
      page: 1,
      limit: 10,
    });
    expect(result.total).toBe(5000);
    expect(result.items).toHaveLength(2);
    expect(model.find).toHaveBeenCalledWith({
      $and: [
        { isDraft: true, draftStage: { $exists: false }, site: 'SITE-A' },
        { _id: { $in: ids } },
      ],
    });
  });

  it('applies status, client and date selection before paging, while export can select all batches', () => {
    const pipeline = productionBatchPagePipeline(
      { site: 'SITE-A', isDraft: { $ne: true } },
      {
        approvalStatus: 'pending',
        view: 'approval',
        page: 3,
        limit: 10,
        clientName: ' KTB ',
        startDate: '2026-10-01',
        endDate: '2026-10-28',
        dateSort: 'production-desc',
      },
    );
    expect(pipeline[0]).toEqual({
      $match: { site: 'SITE-A', isDraft: { $ne: true } },
    });
    const facet = pipeline.find(
      (stage): stage is PipelineStage.Facet => '$facet' in stage,
    );
    expect(facet?.$facet.items[0]).toMatchObject({
      $match: {
        normalizedClients: 'ktb',
        '_id.date': { $gte: '2026-10-01', $lte: '2026-10-28' },
      },
    });
    expect(facet?.$facet.items).toContainEqual({ $skip: 20 });
    const exported = productionBatchPagePipeline({}, { view: 'records' }).find(
      (stage): stage is PipelineStage.Facet => '$facet' in stage,
    );
    expect(
      exported?.$facet.items.some(
        (stage) => '$limit' in stage || '$skip' in stage,
      ),
    ).toBe(false);
  });

  it('rejects fractional pagination, unbounded page sizes, and unknown view modes', async () => {
    for (const input of [
      { page: '1.5' },
      { limit: '101' },
      { view: 'anything' },
    ]) {
      expect(
        (await validate(plainToInstance(ListMenuProductionsQueryDto, input)))
          .length,
      ).toBeGreaterThan(0);
    }
  });
});
