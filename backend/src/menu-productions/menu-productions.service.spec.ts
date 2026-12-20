import type { MenuProduction } from './schemas/menu-production.schema';
import { NotFoundException } from '@nestjs/common';
import { MenuProductionsService } from './menu-productions.service';

describe('MenuProductionsService sales input', () => {
  const createService = (menuProductionModel: Record<string, jest.Mock>) =>
    new MenuProductionsService(
      menuProductionModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );

  const draftQuery = (rows: unknown[]) => ({
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(rows),
  });

  it('syncs production drafts across chefs and sites while keeping manual prices without a site price', async () => {
    const drafts = ['SITE-A', 'SITE-B', 'SITE-C'].map((site) => ({
      _id: `draft-${site}`,
      recipeId: `recipe-${site}`,
      menuName: 'Chicken',
      category: 'Main',
      recipeVersion: 1,
      createdBy: `chef-${site}`,
      site,
      portion: 10,
      cost: 0,
      productionDate: '2026-10-07',
      ingredientVendors:
        site === 'SITE-B'
          ? [{ ingredientIndex: 0, vendor: 'CUSTOM', price: 5 }]
          : [],
      recipeSnapshot: {
        portionSize: 10,
        ingredients: [
          {
            ingredientType: 'IT',
            productCode: 'IT001',
            name: 'Chicken',
            unitOfMeasures: 'KG',
            qty: 2,
            priceUom: 5,
            priceSource: 'manual',
          },
        ],
      },
    }));
    const menuProductionModel = {
      find: jest
        .fn()
        .mockReturnValue({ lean: jest.fn().mockResolvedValue(drafts) }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    };
    const recipeModel = {
      find: jest.fn().mockReturnValue({
        select: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      }),
    };
    const findVendorPrices = jest
      .fn()
      .mockImplementation(({ site }) =>
        Promise.resolve(
          site === 'SITE-A'
            ? [{ vendor: 'Local vendor', unitOfMeasures: 'KG', price: 10 }]
            : [],
        ),
      );
    const service = new MenuProductionsService(
      menuProductionModel as never,
      {} as never,
      recipeModel as never,
      {} as never,
      {} as never,
      {} as never,
      { findVendorPrices } as never,
    );

    await expect(service.syncDraftCosts()).resolves.toEqual({
      scannedDrafts: 3,
      updatedDrafts: 3,
      skippedDrafts: 0,
    });
    expect(menuProductionModel.find).toHaveBeenCalledWith({
      isDraft: true,
      draftStage: { $exists: false },
      draftBatchChange: { $exists: false },
    });
    expect(findVendorPrices).toHaveBeenCalledWith(
      expect.objectContaining({
        site: 'SITE-A',
        ownSiteOnly: true,
      }),
    );
    expect(findVendorPrices).toHaveBeenCalledWith(
      expect.objectContaining({
        site: 'SITE-B',
        ownSiteOnly: true,
      }),
    );
    expect(findVendorPrices).toHaveBeenCalledWith(
      expect.objectContaining({
        site: 'SITE-C',
        ownSiteOnly: true,
      }),
    );
    const updates = menuProductionModel.updateOne.mock
      .calls as unknown as Array<
      [
        { _id: string; isDraft: boolean },
        {
          $set: {
            cost: number;
            estimatedTotalCost: number;
            ingredientVendors: Array<{ price: number; vendor?: string }>;
          };
        },
      ]
    >;
    expect(updates.map(([filter]) => filter)).toEqual([
      { _id: 'draft-SITE-A', isDraft: true },
      { _id: 'draft-SITE-B', isDraft: true },
      { _id: 'draft-SITE-C', isDraft: true },
    ]);
    expect(updates[0][1].$set).toMatchObject({
      cost: 20,
      estimatedTotalCost: 20,
      ingredientVendors: [{ price: 10, vendor: 'Local vendor' }],
    });
    expect(updates[1][1].$set).toMatchObject({
      cost: 10,
      estimatedTotalCost: 10,
      ingredientVendors: [{ price: 5, vendor: 'CUSTOM' }],
    });
    expect(updates[2][1].$set).toMatchObject({
      cost: 10,
      estimatedTotalCost: 10,
      ingredientVendors: [{ price: 5 }],
    });
  });

  it('keeps submitted MPR costs and ingredient prices independent of later recipe price changes', async () => {
    const recipeId = '507f1f77bcf86cd799439011';
    const ingredient = {
      productCode: 'IT001',
      name: 'Chicken',
      unitOfMeasures: 'KG',
      qty: 2,
      priceUom: 999,
    };
    const submittedMenus: Array<Partial<MenuProduction> & { _id: string }> = [
      {
        _id: 'legacy-menu',
        recipeId,
        menuName: 'Chicken',
        category: 'Main',
        site: 'SITE-A',
        productionDate: '2026-01-01',
        portion: 10,
        cost: 100,
        isDraft: false,
        ingredientVendors: [{ ingredientIndex: 0, price: 5 }],
      },
      {
        _id: 'saved-menu',
        recipeId,
        menuName: 'Chicken',
        category: 'Main',
        site: 'SITE-A',
        productionDate: '2026-01-02',
        portion: 10,
        cost: 20,
        estimatedTotalCost: 20,
        isDraft: false,
        ingredientVendors: [
          { ingredientIndex: 0, price: 10, ingredientCost: 20 },
        ],
        recipeSnapshot: {
          portionSize: 10,
          ingredients: [{ ...ingredient, priceUom: 10 }],
        },
      },
    ];
    const legacyStatuses = [
      ['pending', 'not-requested'],
      ['rejected', 'not-requested'],
      ['approved', 'requested'],
      ['approved', 'fulfilled'],
      ['approved', 'cancelled'],
    ] as const;
    for (const [
      index,
      [approvalStatus, storeRequestStatus],
    ] of legacyStatuses.entries()) {
      submittedMenus.push({
        ...submittedMenus[1],
        _id: `historical-${index}`,
        productionDate: `2026-01-0${index + 3}`,
        approvalStatus,
        storeRequestStatus,
        // Historical detail may disagree with the menu total, as in MPR1029.
        ingredientVendors: [
          { ingredientIndex: 0, price: 11450, ingredientCost: 137400 },
        ],
        estimatedTotalCost: 22900,
      });
    }
    const originalMenus = structuredClone(submittedMenus);
    const menuProductionModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(submittedMenus),
        }),
      }),
      updateOne: jest.fn(),
      updateMany: jest.fn(),
    };
    const recipeModel = {
      find: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: recipeId,
            name: 'Chicken',
            portionSize: 10,
            ingredients: [ingredient],
          },
        ]),
      }),
    };
    const sites = {
      findSummariesByCodes: jest
        .fn()
        .mockResolvedValue(new Map([['SITE-A', { name: 'Site Alpha' }]])),
    };
    const service = new MenuProductionsService(
      menuProductionModel as never,
      {} as never,
      recipeModel as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findLookupsByNormalizedCodes: jest.fn().mockResolvedValue([]),
      } as never,
      sites as never,
    );

    const result = await service.buildStoreRequestGroups({});
    expect(sites.findSummariesByCodes).toHaveBeenCalledTimes(1);
    expect(sites.findSummariesByCodes).toHaveBeenCalledWith(['SITE-A']);
    expect(
      result.items.every(
        (group) => group.site === 'SITE-A' && group.siteName === 'Site Alpha',
      ),
    ).toBe(true);
    expect(result.items[0].items[0]).toMatchObject({
      cost: 100,
      estimatedCost: 100,
      ingredients: [{ ingredientCost: undefined, price: 5 }],
    });
    expect(result.items[1].items[0]).toMatchObject({
      cost: 20,
      estimatedCost: 20,
      ingredients: [{ ingredientCost: 20, price: 10 }],
    });
    for (const group of result.items.slice(2)) {
      expect(group.items[0]).not.toHaveProperty('costCalculationVersion');
      expect(group.items[0]).toMatchObject({
        estimatedCost: 22900,
        ingredients: [{ qty: 2, price: 11450, ingredientCost: 137400 }],
      });
    }
    expect(result.items).toHaveLength(2 + legacyStatuses.length);
    expect(submittedMenus).toEqual(originalMenus);
    expect(menuProductionModel.updateOne).not.toHaveBeenCalled();
    expect(menuProductionModel.updateMany).not.toHaveBeenCalled();
  });

  it('reads analytics batches by date and site without backfilling or including drafts', async () => {
    const find = jest.fn().mockReturnValue({
      sort: jest
        .fn()
        .mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
    });
    const service = createService({ find });
    expect(
      await service.buildAnalyticsProductionGroups(
        '2026-10-01',
        '2026-10-13',
        'SITE-001',
      ),
    ).toEqual([]);
    expect(find).toHaveBeenCalledWith({
      isDraft: { $ne: true },
      productionDate: { $gte: '2026-10-01', $lte: '2026-10-13' },
      site: 'SITE-001',
    });
  });

  it('filters analytics by client code together with production date and site', async () => {
    const find = jest.fn().mockReturnValue({
      sort: jest
        .fn()
        .mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
    });
    const service = createService({ find });
    await service.buildAnalyticsProductionGroups(
      '2026-10-01',
      '2026-10-13',
      'SITE-001',
      ' KTB ',
    );
    expect(find).toHaveBeenCalledWith({
      isDraft: { $ne: true },
      productionDate: { $gte: '2026-10-01', $lte: '2026-10-13' },
      site: 'SITE-001',
      clientId: 'KTB',
    });
  });

  it('restricts dashboard analytics to the union of explicitly allowed sites', async () => {
    const find = jest.fn().mockReturnValue({
      sort: jest
        .fn()
        .mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
    });
    const service = createService({ find });
    await service.buildAnalyticsProductionGroups('2026-10-01', '2026-10-28', [
      'A',
      'B',
    ]);
    expect(find).toHaveBeenCalledWith({
      isDraft: { $ne: true },
      productionDate: { $gte: '2026-10-01', $lte: '2026-10-28' },
      $or: [{ site: 'A' }, { site: 'B' }],
    });
    find.mockClear();
    expect(
      await service.buildAnalyticsProductionGroups(
        '2026-10-01',
        '2026-10-28',
        [],
      ),
    ).toEqual([]);
    expect(find).not.toHaveBeenCalled();
  });

  it('uses a local price instead of a corporate reference price for production', () => {
    const service = createService({});
    const snapshot = service['calculateMenuProductionCostSnapshot'](
      {
        recipeId: 'recipe-1',
        portion: 1,
        cost: 0,
        productionDate: '2026-10-07',
        ingredientVendors: [
          {
            ingredientIndex: 0,
            vendor: 'Local vendor',
            site: 'Local site',
            price: 30,
          },
        ],
      },
      {
        id: 'recipe-1',
        name: 'Chicken',
        category: 'Main',
        version: 1,
        portionSize: 1,
        ingredients: [
          {
            productCode: 'IT001',
            name: 'Chicken',
            unitOfMeasures: 'KG',
            qty: 2,
            priceUom: 10,
            priceSourceSite: 'JAKARTA-A',
          },
        ],
      },
    );
    expect(snapshot.estimatedTotalCost).toBe(60);
  });

  it('requires an explicit local price for reference ingredients and leaves incomplete drafts unpriced', () => {
    const service = createService({});
    const input = {
      recipeId: 'recipe-1',
      portion: 1,
      cost: 0,
      productionDate: '2026-10-07',
    };
    const recipe = {
      id: 'recipe-1',
      name: 'Chicken',
      category: 'Main',
      version: 1,
      portionSize: 1,
      ingredients: [
        {
          productCode: 'IT001',
          name: 'Chicken',
          unitOfMeasures: 'KG',
          qty: 2,
          priceUom: 10,
          priceSourceSite: 'JAKARTA-A',
        },
      ],
    };
    expect(() =>
      service['calculateMenuProductionCostSnapshot'](input, recipe),
    ).toThrow('Local price is required');
    expect(
      service['calculateMenuProductionCostSnapshot'](
        { ...input, saveAsDraft: true },
        recipe,
      ).estimatedTotalCost,
    ).toBeUndefined();
  });

  describe('legacy material production prices', () => {
    const recipe = {
      id: 'recipe-1',
      name: 'Legacy recipe',
      category: 'Main',
      version: 1,
      portionSize: 1,
      ingredients: [
        {
          productCode: 'IT001',
          name: 'Legacy material',
          unitOfMeasures: 'KG',
          qty: 2,
          priceUom: 10000,
          foodCost: 20000,
          priceSource: 'manual' as const,
        },
      ],
    };
    const input = {
      recipeId: 'recipe-1',
      portion: 3,
      cost: 0,
      productionDate: '2026-10-26',
    };

    it('requires a new production price despite the saved recipe price', () => {
      const service = createService({});
      expect(() =>
        service['calculateMenuProductionCostSnapshot'](input, recipe),
      ).toThrow('Enter a new price greater than 0');
      expect(() =>
        service['calculateMenuProductionCostSnapshot'](
          {
            ...input,
            ingredientVendors: [
              { ingredientIndex: 0, vendor: 'NO VENDOR', price: 0 },
            ],
          },
          recipe,
        ),
      ).toThrow('Enter a new price greater than 0');
    });

    it('saves different prices for separate productions without changing the recipe', () => {
      const service = createService({});
      for (const price of [11000, 13000]) {
        const snapshot = service['calculateMenuProductionCostSnapshot'](
          {
            ...input,
            ingredientVendors: [
              { ingredientIndex: 0, vendor: 'NO VENDOR', price },
            ],
          },
          recipe,
        );
        expect(snapshot.estimatedTotalCost).toBe(price * 6);
        expect(snapshot.ingredientVendors[0]).toMatchObject({
          price,
          vendor: 'NO VENDOR',
        });
      }
      expect(recipe.ingredients[0].priceUom).toBe(10000);
    });

    it('allows an incomplete draft without copying the recipe price and restores its saved price', () => {
      const service = createService({});
      const draft = service['calculateMenuProductionCostSnapshot'](
        { ...input, saveAsDraft: true },
        recipe,
      );
      expect(draft.estimatedTotalCost).toBeUndefined();
      expect(draft.ingredientVendors[0].price).toBeUndefined();
      const saved = service['calculateMenuProductionCostSnapshot'](
        {
          ...input,
          saveAsDraft: true,
          ingredientVendors: [
            { ingredientIndex: 0, vendor: 'NO VENDOR', price: 11000 },
          ],
        },
        recipe,
      );
      const submitted = service['calculateMenuProductionCostSnapshot'](
        {
          ...input,
          ingredientVendors: saved.ingredientVendors,
        },
        recipe,
      );
      expect(submitted.estimatedTotalCost).toBe(66000);
    });

    it('does not reuse an old recipe price when the production explicitly needs a manual price', () => {
      const service = createService({});
      const oldPricedRecipe = {
        ...recipe,
        ingredients: [
          { ...recipe.ingredients[0], priceSource: 'pricelist' as const },
        ],
      };
      const unpricedInput = {
        ...input,
        ingredientVendors: [{ ingredientIndex: 0, vendor: 'NO VENDOR' }],
      };
      expect(() =>
        service['calculateMenuProductionCostSnapshot'](
          unpricedInput,
          oldPricedRecipe,
        ),
      ).toThrow('Enter a new price greater than 0');
      expect(
        service['calculateMenuProductionCostSnapshot'](
          { ...unpricedInput, saveAsDraft: true },
          oldPricedRecipe,
        ).estimatedTotalCost,
      ).toBeUndefined();
    });
  });

  it('only updates unapproved sales on an open MPR', async () => {
    const findOneAndUpdate = jest.fn().mockResolvedValue(null);
    const service = createService({ findOneAndUpdate });
    await expect(
      service.updateSalesDetails(
        'menu-id',
        { sellingPricePerPax: 15000, sellingQuantity: 100 },
        undefined,
        'Admin Site',
      ),
    ).rejects.toThrow(NotFoundException);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: 'menu-id',
        salesApprovalStatus: { $ne: 'approved' },
        storeRequestStatus: 'not-requested',
        isDraft: { $ne: true },
        groupSales: { $exists: false },
      }),
      expect.any(Object),
      { returnDocument: 'after' },
    );
  });

  it('requires an existing batch when submitting sales details', async () => {
    const find = jest
      .fn()
      .mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    const updateMany = jest.fn();
    const service = createService({ find, updateMany });
    await expect(
      service.updateBatchSalesDetails(
        'MPR0038',
        {
          productionCode: 'MPR0038',
          sellingPricePerPax: 15000,
          sellingQuantity: 100,
        },
        undefined,
        'Admin Site',
      ),
    ).rejects.toThrow(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('dispatches an email to Unit Manager after batch sales details are submitted', async () => {
    const updatedItems = [
      {
        _id: 'menu-1',
        productionCode: 'MPR0038',
        menuName: 'Soup',
        productionDate: '2026-08-28',
        site: 'S001',
        createdBy: 'chef-1',
        unitManagerId: '507f1f77bcf86cd799439011',
        approvalStatus: 'pending',
        storeRequestStatus: 'not-requested',
      },
    ];
    const lean = jest.fn().mockResolvedValue(updatedItems);
    const menuProductionModel = {
      updateMany: jest.fn().mockResolvedValue({ matchedCount: 1 }),
      find: jest.fn().mockReturnValue({ lean }),
    };
    const notifications = {
      createHierarchicalNotification: jest.fn().mockResolvedValue(undefined),
    };
    const workflowMail = {
      notifyMenuProductionsReadyForApproval: jest
        .fn()
        .mockResolvedValue(undefined),
    };
    const service = new MenuProductionsService(
      menuProductionModel as never,
      {} as never,
      {} as never,
      {} as never,
      notifications as never,
      workflowMail as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );

    await service.updateBatchSalesDetails(
      'MPR0038',
      {
        productionCode: 'MPR0038',
        sellingPricePerPax: 15000,
        sellingQuantity: 100,
      },
      'S001',
      'Admin Site',
    );

    expect(menuProductionModel.updateMany).toHaveBeenNthCalledWith(
      1,
      {
        productionCode: 'MPR0038',
        isDraft: { $ne: true },
        storeRequestStatus: { $in: ['not-requested', 'requested'] },
        salesApprovalStatus: { $ne: 'approved' },
        site: 'S001',
      },
      {
        $set: expect.objectContaining({
          sellingPricePerPax: 15000,
          sellingQuantity: 100,
          salesInputBy: 'Admin Site',
        }),
        $unset: {
          salesRejectionReason: 1,
          salesRejectedBy: 1,
          salesRejectedAt: 1,
          salesApprovedBy: 1,
          salesApprovedAt: 1,
        },
      },
    );

    expect(
      workflowMail.notifyMenuProductionsReadyForApproval,
    ).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: 'menu-1',
          productionCode: 'MPR0038',
          site: 'S001',
          unitManagerId: '507f1f77bcf86cd799439011',
        }),
      ],
      expect.stringMatching(/^sales-resubmission-/),
    );
  });

  it('lists shared menu production drafts in the chef site', async () => {
    const lean = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ lean });
    const find = jest
      .fn()
      .mockReturnValue({ sort, lean: jest.fn().mockResolvedValue([]) });
    const service = createService({ find });

    await service.findDrafts('chef-1', 'SITE-001');

    expect(find).toHaveBeenCalledWith({
      draftStage: { $exists: false },
      isDraft: true,
      site: 'SITE-001',
    });
  });

  it('lists drafts across chefs for superadmin while preserving site scope', async () => {
    const lean = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ lean });
    const find = jest
      .fn()
      .mockReturnValue({ sort, lean: jest.fn().mockResolvedValue([]) });
    const service = createService({ find });
    await service.findDrafts('admin-1', undefined, true);
    expect(find).toHaveBeenLastCalledWith({
      draftStage: { $exists: false },
      isDraft: true,
    });
    await service.findDrafts('admin-1', 'SITE-001', true);
    expect(find).toHaveBeenLastCalledWith({
      draftStage: { $exists: false },
      isDraft: true,
      site: 'SITE-001',
    });
  });

  it.each([false, true])(
    'deletes a shared draft within the actor scope (superadmin: %s)',
    async (allChefs) => {
      const draft = {
        _id: 'anchor',
        productionCode: 'MPR0001',
        site: 'SITE-001',
        createdBy: 'chef-a',
      };
      const find = jest
        .fn()
        .mockReturnValue(draftQuery([draft, { ...draft, _id: 'row' }]));
      const deleteOne = jest.fn();
      const service = createService({
        find,
        updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
        deleteMany: jest.fn(),
        deleteOne,
      });
      await expect(
        service.deleteDraft(
          ' MPR0001 ',
          'chef-b',
          allChefs ? undefined : 'SITE-001',
          allChefs,
        ),
      ).resolves.toEqual({ productionCode: 'MPR0001', deletedCount: 2 });
      expect(find).toHaveBeenCalledWith({
        productionCode: 'MPR0001',
        isDraft: true,
        ...(allChefs ? {} : { site: 'SITE-001' }),
      });
      expect(deleteOne).toHaveBeenCalledWith(
        expect.objectContaining({ _id: 'anchor', isDraft: true }),
      );
    },
  );

  it('rejects missing draft identity or code before deleting', async () => {
    const deleteMany = jest.fn();
    const service = createService({ deleteMany });
    await expect(service.deleteDraft('MPR0001')).rejects.toThrow();
    await expect(service.deleteDraft(' ', 'chef-1')).rejects.toThrow();
    await expect(service.findDrafts()).rejects.toThrow();
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('reports a missing, submitted, or inaccessible draft without deleting it', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 0 });
    const service = createService({
      deleteMany,
      find: jest.fn().mockReturnValue(draftQuery([])),
    });
    await expect(
      service.deleteDraft('MPR0001', 'chef-1', 'SITE-001'),
    ).rejects.toThrow('Menu production draft not found.');
  });

  it('includes owner names in the draft list using one lookup', async () => {
    const items = [{ createdBy: 'chef-1' }, { createdBy: 'chef-1' }];
    const users = {
      findNamesByIds: jest
        .fn()
        .mockResolvedValue(new Map([['chef-1', 'Chef One']])),
    };
    const service = new MenuProductionsService(
      {
        find: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([]),
          sort: jest
            .fn()
            .mockReturnValue({ lean: jest.fn().mockResolvedValue(items) }),
        }),
      } as never,
      {} as never,
      {} as never,
      users as never,
      {} as never,
      {} as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );
    const result = await service.findDrafts('admin-1', undefined, true);
    expect(users.findNamesByIds).toHaveBeenCalledWith(['chef-1']);
    expect(result.items).toEqual(
      items.map((item) => ({ ...item, createdByName: 'Chef One' })),
    );
  });

  it.each([false, true])(
    'preserves draft owner and site when replacing it (superadmin: %s)',
    async (allChefs) => {
      const draft = { _id: 'anchor', createdBy: 'chef-1', site: 'SITE-001' };
      const find = jest.fn().mockReturnValue(draftQuery([draft]));
      const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
      const service = createService({
        find,
        deleteMany,
        updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
        updateMany: jest.fn(),
        deleteOne: jest.fn(),
      });
      const createMany = jest
        .spyOn(service, 'createMany')
        .mockResolvedValue([]);
      const input = {
        recipeId: 'recipe-1',
        portion: 1,
        cost: 0,
        productionDate: '2026-10-27',
        chefId: 'other-chef',
        site: 'OTHER-SITE',
      };
      await service.replaceDraft(
        'MPR0001',
        [input],
        allChefs ? 'admin-1' : 'chef-b',
        allChefs ? undefined : 'SITE-001',
        'admin-1',
        allChefs,
      );
      expect(find).toHaveBeenCalledWith({
        productionCode: 'MPR0001',
        isDraft: true,
        ...(allChefs ? {} : { site: 'SITE-001' }),
      });
      expect(createMany).toHaveBeenCalledWith(
        [{ ...input, saveAsDraft: true }],
        'chef-1',
        'SITE-001',
        'admin-1',
        1,
        expect.objectContaining({
          editor: allChefs ? 'admin-1' : 'chef-b',
          rows: [draft],
        }),
      );
    },
  );

  it('keeps inaccessible drafts intact when replacement fails', async () => {
    const find = jest.fn().mockReturnValue(draftQuery([]));
    const deleteMany = jest.fn();
    const service = createService({
      find,
      deleteMany,
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      updateMany: jest.fn(),
      deleteOne: jest.fn(),
    });
    await expect(
      service.replaceDraft('MPR0001', [], 'other-chef', 'SITE-001'),
    ).rejects.toThrow('Menu production draft not found.');
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'records the created date when submitting a draft (superadmin: %s)',
    async (allChefs) => {
      const submittedItems = [
        {
          _id: 'menu-1',
          productionCode: 'MPR0038',
          menuName: 'Soup',
          productionDate: '2026-08-28',
          group: 'Asian',
          site: 'SITE-001',
          createdBy: 'chef-1',
        },
      ];
      const query = draftQuery(submittedItems);
      const updateMany = jest.fn().mockResolvedValue({ matchedCount: 1 });
      const notifications = {
        createHierarchicalNotification: jest.fn().mockResolvedValue(undefined),
      };
      const workflowMail = {
        notifyMenuProductionsSubmitted: jest.fn().mockResolvedValue(undefined),
      };
      const service = new MenuProductionsService(
        {
          updateMany,
          updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
          find: jest.fn().mockReturnValue(query),
        } as never,
        {} as never,
        {} as never,
        {} as never,
        notifications as never,
        workflowMail as never,
        { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
      );

      await service.submitDraftBatch(
        'MPR0038',
        allChefs ? 'admin-1' : 'chef-b',
        'SITE-001',
        allChefs,
      );

      expect(updateMany).toHaveBeenCalledWith(
        {
          productionCode: 'MPR0038',
          _id: { $ne: 'menu-1' },
          isDraft: true,
          site: 'SITE-001',
        },
        {
          $set: {
            isDraft: false,
            salesApprovalStatus: 'pending',
            submittedAt: expect.any(Date) as Date,
            submittedBy: allChefs ? 'admin-1' : 'chef-b',
          },
        },
      );
    },
  );

  it('does not submit an incomplete production draft using corporate reference prices', async () => {
    const draft = {
      recipeId: '507f1f77bcf86cd799439011',
      group: 'Main Course',
      portion: 1,
      productionDate: '2026-10-07',
      ingredientVendors: [],
    };
    const model = {
      find: jest.fn().mockReturnValue(draftQuery([draft])),
      updateMany: jest.fn(),
    };
    const recipes = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: draft.recipeId,
              name: 'Chicken',
              category: 'Main',
              portionSize: 1,
              ingredients: [
                {
                  productCode: 'IT001',
                  name: 'Chicken',
                  unitOfMeasures: 'KG',
                  qty: 1,
                  priceUom: 10,
                  priceSourceSite: 'JAKARTA-A',
                },
              ],
            },
          ]),
        }),
      }),
    };
    const service = new MenuProductionsService(
      model as never,
      {} as never,
      recipes as never,
      {} as never,
      {} as never,
      {} as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );
    await expect(
      service.submitDraftBatch('MPR001', 'chef-1', 'LOCAL'),
    ).rejects.toThrow('Local price is required');
    expect(model.updateMany).not.toHaveBeenCalled();
  });

  it('does not submit a production draft without Group By', async () => {
    const model = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([
          {
            recipeId: '507f1f77bcf86cd799439011',
            group: '   ',
            portion: 1,
            productionDate: '2026-10-07',
          },
        ]),
      }),
      updateMany: jest.fn(),
    };
    const service = new MenuProductionsService(
      model as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.submitDraftBatch('MPR001', 'chef-1', 'LOCAL'),
    ).rejects.toThrow('Group By is required for every menu.');
    expect(model.updateMany).not.toHaveBeenCalled();
  });
});

describe('MenuProductionsService batch approval flow', () => {
  const makeService = (
    updated: Record<string, unknown>,
    reviewedBatch: Array<Record<string, unknown>>,
  ) => {
    const salesLean = jest.fn().mockResolvedValue({
      sellingPricePerPax: 15000,
      sellingQuantity: 100,
    });
    const findOne = jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: salesLean }),
    });
    const updatedLean = jest.fn().mockResolvedValue(updated);
    const findOneAndUpdate = jest.fn().mockReturnValue({ lean: updatedLean });
    const batchLean = jest.fn().mockResolvedValue(reviewedBatch);
    const find = jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: batchLean }),
    });
    const updateMany = jest.fn().mockResolvedValue({ matchedCount: 1 });
    const notifications = {
      createHierarchicalNotification: jest.fn().mockResolvedValue(undefined),
      markRoleNotificationsAsRead: jest.fn().mockResolvedValue(undefined),
    };
    const workflowMail = {
      notifyMenuProductionBatchReviewed: jest.fn().mockResolvedValue(undefined),
    };
    const menuProductionModel = {
      findOne,
      findOneAndUpdate,
      find,
      updateMany,
    };
    return {
      findOneAndUpdate,
      notifications,
      updateMany,
      workflowMail,
      service: new MenuProductionsService(
        menuProductionModel as never,
        {} as never,
        {} as never,
        {} as never,
        notifications as never,
        workflowMail as never,
        { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
      ),
    };
  };

  it('keeps an approved menu out of Storekeeper while its batch is pending', async () => {
    const updated = {
      _id: 'menu-1',
      productionCode: 'MPR0038',
      menuName: 'Soup',
      site: 'S001',
      createdBy: 'chef-1',
      approvalStatus: 'approved',
    };
    const {
      findOneAndUpdate,
      notifications,
      service,
      updateMany,
      workflowMail,
    } = makeService(updated, [
      updated,
      {
        _id: 'menu-2',
        productionCode: 'MPR0038',
        menuName: 'Rice',
        site: 'S001',
        createdBy: 'chef-1',
        approvalStatus: 'pending',
      },
    ]);

    await service.setApprovalStatus(
      'menu-1',
      'approved',
      'S001',
      'Unit Manager',
      '507f1f77bcf86cd799439011',
    );

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({
          approvalStatus: 'approved',
          storeRequestStatus: 'not-requested',
        }),
      }),
      { returnDocument: 'after' },
    );
    expect(updateMany).not.toHaveBeenCalled();
    expect(notifications.createHierarchicalNotification).not.toHaveBeenCalled();
    expect(notifications.markRoleNotificationsAsRead).not.toHaveBeenCalled();
    expect(
      workflowMail.notifyMenuProductionBatchReviewed,
    ).not.toHaveBeenCalled();
  });

  it('returns the whole batch to Chef when any reviewed menu is rejected', async () => {
    const updated = {
      _id: 'menu-2',
      productionCode: 'MPR0038',
      menuName: 'Rice',
      site: 'S001',
      createdBy: 'chef-1',
      approvalStatus: 'rejected',
    };
    const reviewedBatch = [
      {
        _id: 'menu-1',
        productionCode: 'MPR0038',
        menuName: 'Soup',
        site: 'S001',
        createdBy: 'chef-1',
        approvalStatus: 'approved',
      },
      updated,
    ];
    const { notifications, service, updateMany, workflowMail } = makeService(
      updated,
      reviewedBatch,
    );

    const result = await service.setApprovalStatus(
      'menu-2',
      'rejected',
      'S001',
      'Unit Manager',
      '507f1f77bcf86cd799439011',
      'Recipe needs correction',
    );

    expect(updateMany).toHaveBeenCalledWith(
      { productionCode: 'MPR0038', site: 'S001' },
      expect.objectContaining({
        $set: { storeRequestStatus: 'not-requested' },
      }),
    );
    expect(notifications.createHierarchicalNotification).toHaveBeenCalledTimes(
      1,
    );
    expect(notifications.createHierarchicalNotification).toHaveBeenCalledWith(
      'system',
      'Menu Production Returned',
      expect.stringContaining('not forwarded to Storekeeper'),
      'S001',
      'chef',
      'STORE_REQUEST_RECORDS',
      { productionCode: 'MPR0038' },
    );
    expect(workflowMail.notifyMenuProductionBatchReviewed).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ approvalStatus: 'approved' }),
        expect.objectContaining({ approvalStatus: 'rejected' }),
      ]),
    );
    expect(result.storeRequestStatus).toBe('not-requested');
  });

  it('forwards the batch to Storekeeper only when every menu is approved', async () => {
    const updated = {
      _id: 'menu-2',
      productionCode: 'MPR0038',
      menuName: 'Rice',
      site: 'S001',
      createdBy: 'chef-1',
      approvalStatus: 'approved',
    };
    const { notifications, service, updateMany } = makeService(updated, [
      {
        _id: 'menu-1',
        productionCode: 'MPR0038',
        menuName: 'Soup',
        site: 'S001',
        createdBy: 'chef-1',
        approvalStatus: 'approved',
      },
      updated,
    ]);

    const result = await service.setApprovalStatus(
      'menu-2',
      'approved',
      'S001',
      'Unit Manager',
      '507f1f77bcf86cd799439011',
    );

    expect(updateMany).toHaveBeenCalledWith(
      { productionCode: 'MPR0038', site: 'S001' },
      { $set: { storeRequestStatus: 'requested' } },
    );
    expect(notifications.createHierarchicalNotification).toHaveBeenCalledWith(
      'chef-1',
      'New Store Request Dispatched',
      expect.stringContaining('All 2 menus'),
      'S001',
      'storekeeper',
      'STORE_REQUEST_STOREKEEPER',
      { productionCode: 'MPR0038' },
    );
    expect(result.storeRequestStatus).toBe('requested');
  });
});

describe('MenuProductionsService rejected menu replacement', () => {
  const oldRecipeId = '507f1f77bcf86cd799439011';
  const replacementRecipeId = '507f1f77bcf86cd799439012';
  const chefId = '507f1f77bcf86cd799439013';

  it('replaces only the Chef rejected menu and returns it to pending review', async () => {
    const existing = {
      _id: 'menu-1',
      recipeId: oldRecipeId,
      productionCode: 'MPR0038',
      productionDate: '2026-09-07',
      portion: 100,
      site: 'S001',
      createdBy: chefId,
      approvalStatus: 'rejected',
      sellingPricePerPax: 25000,
      sellingQuantity: 100,
      estimatedRevenue: 2500000,
      salesInputBy: 'Admin Site',
    };
    const replacementRecipe = {
      _id: replacementRecipeId,
      recipeCode: 'RCP0027',
      version: 2,
      name: 'Replacement Soup',
      category: 'Asian',
      portionSize: 10,
      ingredients: [
        {
          productCode: 'IT0001',
          name: 'Ingredient',
          unitOfMeasures: 'KG',
          qty: 2,
          priceUom: 50000,
        },
      ],
    };
    const menuFindOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(existing),
    });
    const updated = {
      ...existing,
      recipeId: replacementRecipeId,
      portion: 120,
      recipeCode: 'RCP0027',
      recipeVersion: 2,
      menuName: 'Replacement Soup',
      category: 'Asian',
      approvalStatus: 'pending',
      storeRequestStatus: 'not-requested',
    };
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(updated),
    });
    const revisedBatch = [
      updated,
      { ...updated, _id: 'menu-2', menuName: 'Replacement Rice' },
      { ...updated, _id: 'menu-3', menuName: 'Replacement Noodles' },
    ];
    const menuFind = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(revisedBatch),
    });
    const recipeFind = jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([replacementRecipe]),
      }),
    });
    const notifications = {
      createHierarchicalNotification: jest.fn().mockResolvedValue(undefined),
    };
    const workflowMail = {
      notifyMenuProductionsSubmitted: jest.fn().mockResolvedValue(undefined),
    };
    const service = new MenuProductionsService(
      { findOne: menuFindOne, findOneAndUpdate, find: menuFind } as never,
      {} as never,
      { find: recipeFind } as never,
      {} as never,
      notifications as never,
      workflowMail as never,
      {
        findVendorPrices: jest.fn().mockResolvedValue([
          {
            productCode: 'IT0001',
            vendor: 'Vendor A',
            unitOfMeasures: 'KG',
            site: 'S001',
            price: 60000,
          },
        ]),
      } as never,
    );

    const result = await service.changeRejectedMenu(
      'menu-1',
      {
        recipeId: replacementRecipeId,
        group: 'Indo 2',
        portion: 120,
        ingredientVendors: [
          {
            ingredientIndex: 0,
            productCode: 'IT0001',
            name: 'Ingredient',
            unitOfMeasures: 'KG',
            vendor: 'Vendor A',
            site: 'S001',
            price: 60000,
          },
        ],
      },
      chefId,
      'S001',
    );

    const expectedFilter = {
      _id: 'menu-1',
      approvalStatus: 'rejected',
      isDraft: { $ne: true },
      site: 'S001',
    };
    expect(menuFindOne).toHaveBeenCalledWith(expectedFilter);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { ...expectedFilter, salesApprovalStatus: { $exists: false } },
      expect.objectContaining({
        $set: expect.objectContaining({
          recipeId: replacementRecipeId,
          recipeCode: 'RCP0027',
          recipeVersion: 2,
          menuName: 'Replacement Soup',
          category: 'Asian',
          group: 'Indo 2',
          portion: 120,
          estimatedTotalCost: 1440000,
          estimatedCostPerPax: 12000,
          ingredientVendors: [
            expect.objectContaining({
              ingredientIndex: 0,
              vendor: 'Vendor A',
              site: 'S001',
              price: 60000,
            }),
          ],
          approvalStatus: 'pending',
          storeRequestStatus: 'not-requested',
        }),
        $unset: expect.objectContaining({
          rejectionReason: 1,
          reviewedBy: 1,
          approvedAt: 1,
          sellingPricePerPax: 1,
          sellingQuantity: 1,
          estimatedRevenue: 1,
          salesInputBy: 1,
        }),
      }),
      { returnDocument: 'after' },
    );
    expect(result).toEqual(updated);
    expect(menuFind).toHaveBeenCalledWith({
      productionCode: 'MPR0038',
      isDraft: { $ne: true },
      site: 'S001',
    });
    expect(notifications.createHierarchicalNotification).toHaveBeenCalledWith(
      chefId,
      'New Menu Production Sales Input',
      expect.stringContaining('awaiting selling price'),
      'S001',
      'admin-site',
      'ADMIN_SITE_MENU_PRODUCTION_SALES',
      { productionCode: 'MPR0038' },
    );
    expect(notifications.createHierarchicalNotification).toHaveBeenCalledTimes(
      1,
    );
    expect(workflowMail.notifyMenuProductionsSubmitted).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'menu-1',
          productionCode: 'MPR0038',
          approvalStatus: 'pending',
        }),
      ]),
      expect.stringMatching(/^replacement-batch-MPR0038-/),
    );
    expect(workflowMail.notifyMenuProductionsSubmitted).toHaveBeenCalledTimes(
      1,
    );
  });

  it('waits for every rejected menu in the MPR to be replaced before notifying Admin Site', async () => {
    const existing = {
      _id: 'menu-1',
      recipeId: oldRecipeId,
      productionCode: 'MPR0038',
      productionDate: '2026-09-07',
      portion: 100,
      site: 'S001',
      createdBy: chefId,
      approvalStatus: 'rejected',
    };
    const replacementRecipe = {
      _id: replacementRecipeId,
      recipeCode: 'RCP0027',
      version: 2,
      name: 'Replacement Soup',
      category: 'Asian',
      portionSize: 10,
      ingredients: [
        {
          productCode: 'IT0001',
          name: 'Ingredient',
          unitOfMeasures: 'KG',
          qty: 2,
          priceUom: 50000,
        },
      ],
    };
    const updated = {
      ...existing,
      recipeId: replacementRecipeId,
      approvalStatus: 'pending',
    };
    const menuFindOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(existing),
    });
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(updated),
    });
    const menuFind = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue([
        updated,
        {
          ...existing,
          _id: 'menu-2',
          approvalStatus: 'rejected',
        },
      ]),
    });
    const recipeFind = jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([replacementRecipe]),
      }),
    });
    const notifications = {
      createHierarchicalNotification: jest.fn().mockResolvedValue(undefined),
    };
    const workflowMail = {
      notifyMenuProductionsSubmitted: jest.fn().mockResolvedValue(undefined),
    };
    const service = new MenuProductionsService(
      { findOne: menuFindOne, findOneAndUpdate, find: menuFind } as never,
      {} as never,
      { find: recipeFind } as never,
      {} as never,
      notifications as never,
      workflowMail as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );

    await service.changeRejectedMenu(
      'menu-1',
      {
        recipeId: replacementRecipeId,
        group: 'Indo 2',
        portion: 120,
        ingredientVendors: [
          {
            ingredientIndex: 0,
            productCode: 'IT0001',
            name: 'Ingredient',
            unitOfMeasures: 'KG',
            vendor: 'Vendor A',
            site: 'S001',
            price: 60000,
          },
        ],
      },
      chefId,
      'S001',
    );

    expect(notifications.createHierarchicalNotification).not.toHaveBeenCalled();
    expect(workflowMail.notifyMenuProductionsSubmitted).not.toHaveBeenCalled();
  });

  it('changes only Group By when the group scope is selected', async () => {
    const existing = {
      _id: 'menu-1',
      productionCode: 'MPR0038',
      productionDate: '2026-09-07',
      group: 'Old Group',
      portion: 100,
      site: 'S001',
      createdBy: chefId,
      approvalStatus: 'rejected',
    };
    const updated = {
      ...existing,
      group: 'New Group',
      approvalStatus: 'pending',
    };
    const menuFindOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(existing),
    });
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(updated),
    });
    const menuFind = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue([{ ...existing, _id: 'menu-2' }]),
    });
    const service = new MenuProductionsService(
      { findOne: menuFindOne, findOneAndUpdate, find: menuFind } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );

    await service.changeRejectedMenu(
      'menu-1',
      { scope: 'group', group: 'New Group' },
      chefId,
      'S001',
    );

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: {
          group: 'New Group',
          approvalStatus: 'pending',
          salesApprovalStatus: 'pending',
          storeRequestStatus: 'not-requested',
        },
      }),
      { returnDocument: 'after' },
    );
  });

  it('changes only Portion and recalculates its costs', async () => {
    const existing = {
      _id: 'menu-1',
      recipeId: oldRecipeId,
      productionCode: 'MPR0038',
      productionDate: '2026-09-07',
      group: 'Indo 1',
      portion: 100,
      site: 'S001',
      createdBy: chefId,
      approvalStatus: 'rejected',
      estimatedTotalCost: 1200000,
      estimatedCostPerPax: 12000,
      ingredientVendors: [
        {
          ingredientIndex: 0,
          productCode: 'IT0001',
          name: 'Ingredient',
          unitOfMeasures: 'KG',
          vendor: 'Vendor A',
          price: 60000,
        },
      ],
    };
    const menuFindOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(existing),
    });
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue({ ...existing, portion: 50 }),
    });
    const menuFind = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue([{ ...existing, _id: 'menu-2' }]),
    });
    const service = new MenuProductionsService(
      { findOne: menuFindOne, findOneAndUpdate, find: menuFind } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );

    await service.changeRejectedMenu(
      'menu-1',
      { scope: 'portion', portion: 50 },
      chefId,
      'S001',
    );

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: {
          portion: 50,
          cost: 600000,
          estimatedTotalCost: 600000,
          estimatedCostPerPax: 12000,
          approvalStatus: 'pending',
          salesApprovalStatus: 'pending',
          storeRequestStatus: 'not-requested',
        },
      }),
      { returnDocument: 'after' },
    );
  });

  it('does not expose a rejected menu outside the Chef site for replacement', async () => {
    const menuFindOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(null),
    });
    const service = new MenuProductionsService(
      { findOne: menuFindOne } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );

    await expect(
      service.changeRejectedMenu(
        'menu-1',
        {
          recipeId: replacementRecipeId,
          group: 'Indo 2',
          portion: 100,
          ingredientVendors: [],
        },
        chefId,
        'S001',
      ),
    ).rejects.toThrow(NotFoundException);

    expect(menuFindOne).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: 'menu-1',
        approvalStatus: 'rejected',
        site: 'S001',
      }),
    );
  });
});

describe('Approved sales during Chef recipe revisions', () => {
  const chefId = '507f1f77bcf86cd799439013';
  const oldRecipeId = '507f1f77bcf86cd799439011';
  const newRecipeId = '507f1f77bcf86cd799439012';
  type Update = {
    $set?: Record<string, unknown>;
    $unset?: Record<string, unknown>;
  };
  const makeRevisionService = (
    salesStatus: 'approved' | 'pending' = 'approved',
  ) => {
    const first: MenuProduction & { _id: string } = {
      _id: 'menu-1',
      recipeId: oldRecipeId,
      productionCode: 'MPR0038',
      productionDate: '2026-11-08',
      site: 'S001',
      createdBy: chefId,
      unitManagerId: 'manager-1',
      group: 'Regular',
      portion: 100,
      menuName: 'Rice',
      category: 'Main',
      cost: 1000,
      isDraft: false,
      approvalStatus: 'rejected',
      storeRequestStatus: 'not-requested',
      salesApprovalStatus: salesStatus,
      salesApprovedBy: 'Manager',
      sellingPricePerPax: 10000,
      sellingQuantity: 100,
      estimatedRevenue: 1000000,
      salesInputBy: 'Admin',
      groupSales: [
        {
          name: 'Regular',
          quantity: 100,
          sellingPricePerPax: 10000,
          estimatedRevenue: 1000000,
        },
      ],
      financeApprovalRequired: true,
      financeControllerIds: ['finance-1'],
      financeCostStatus: 'approved',
      financeSalesStatus: 'approved',
    };
    const records = [
      first,
      { ...first, _id: 'menu-2', approvalStatus: 'approved' as const },
    ];
    const applyUpdate = (record: MenuProduction, update: Update) => {
      Object.assign(record, update.$set);
      for (const key of Object.keys(update.$unset ?? {}))
        Reflect.deleteProperty(record, key);
    };
    const model = {
      findOne: jest
        .fn()
        .mockReturnValue({ lean: () => Promise.resolve({ ...records[0] }) }),
      findOneAndUpdate: jest
        .fn()
        .mockImplementation((_filter: unknown, update: Update) => ({
          lean: () => {
            applyUpdate(records[0], update);
            return Promise.resolve({ ...records[0] });
          },
        })),
      find: jest.fn().mockReturnValue({
        lean: () => Promise.resolve(records.map((record) => ({ ...record }))),
      }),
      updateMany: jest
        .fn()
        .mockImplementation((_filter: unknown, update: Update) => {
          records.forEach((record) => applyUpdate(record, update));
          return Promise.resolve({ matchedCount: records.length });
        }),
    };
    const recipes = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: newRecipeId,
              recipeCode: 'RCP0002',
              version: 1,
              name: 'Soup',
              category: 'Main',
              portionSize: 100,
              ingredients: [],
            },
          ]),
        }),
      }),
    };
    const notifications = {
      createHierarchicalNotification: jest.fn().mockResolvedValue(undefined),
    };
    const mail = {
      notifyMenuProductionsSubmitted: jest.fn().mockResolvedValue(undefined),
      notifyMenuProductionsReadyForApproval: jest
        .fn()
        .mockResolvedValue(undefined),
    };
    const service = new MenuProductionsService(
      model as never,
      {} as never,
      recipes as never,
      {} as never,
      notifications as never,
      mail as never,
      { findVendorPrices: jest.fn().mockResolvedValue([]) } as never,
    );
    return { service, records, model, notifications, mail };
  };

  it('allows another chef at the same site to revise a rejected MPR', async () => {
    const { service, records, model } = makeRevisionService();

    await service.changeRejectedMenu(
      'menu-1',
      { scope: 'group', group: 'Special' },
      'chef-b',
      'S001',
    );

    expect(model.findOne).toHaveBeenCalledWith({
      _id: 'menu-1',
      approvalStatus: 'rejected',
      isDraft: { $ne: true },
      site: 'S001',
    });
    expect(model.updateMany).toHaveBeenCalledWith(
      {
        productionCode: 'MPR0038',
        isDraft: { $ne: true },
        site: 'S001',
      },
      expect.any(Object),
    );
    expect(records[0]).toMatchObject({
      createdBy: chefId,
      group: 'Special',
      approvalStatus: 'pending',
    });
  });

  it('rejects revisions without a chef site', async () => {
    const { service, model } = makeRevisionService();

    await expect(
      service.changeRejectedMenu(
        'menu-1',
        { scope: 'group', group: 'Special' },
        'chef-b',
      ),
    ).rejects.toThrow('Menu production requires a site.');
    expect(model.findOne).not.toHaveBeenCalled();
  });

  it('does not find a rejected MPR from another site', async () => {
    const { service, model } = makeRevisionService();
    model.findOne.mockReturnValue({ lean: () => Promise.resolve(null) });

    await expect(
      service.changeRejectedMenu(
        'menu-1',
        { scope: 'group', group: 'Special' },
        'chef-b',
        'S002',
      ),
    ).rejects.toThrow('Rejected menu production not found.');
    expect(model.findOne).toHaveBeenCalledWith({
      _id: 'menu-1',
      approvalStatus: 'rejected',
      isDraft: { $ne: true },
      site: 'S002',
    });
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([
    [300, 50, 2],
    [50, 300, 12],
  ])(
    'reconciles saved ingredient prices after revising %i to %i portions',
    async (before, after, qty) => {
      const { service, records } = makeRevisionService();
      Object.assign(records[0], {
        costCalculationVersion: 2,
        portion: before,
        recipeSnapshot: {
          portionSize: 25,
          ingredients: [
            { productCode: 'IT-TEA', qty: 1, priceUom: 32000 },
            { productCode: 'IT-OIL', qty: 0.01234567 },
          ],
        },
        ingredientVendors: [
          {
            ingredientIndex: 0,
            price: 11450,
            ingredientCost: (before / 25) * 11450,
          },
          { ingredientIndex: 1, price: 317118 },
        ],
      });
      await service.changeRejectedMenu(
        'menu-1',
        { scope: 'portion', portion: after },
        chefId,
        'S001',
      );
      const tea = qty * 11450;
      const oil = Number((0.01234567 * (after / 25)).toFixed(6)) * 317118;
      expect(
        records[0].ingredientVendors?.map((item) => item.ingredientCost),
      ).toEqual([tea, oil]);
      expect(records[0].estimatedTotalCost).toBe(tea + oil);
      expect(records[0].estimatedCostPerPax).toBeCloseTo(
        (tea + oil) / after,
        5,
      );
    },
  );

  it('preserves approved sales and returns a replaced recipe directly to Unit Manager', async () => {
    const { service, records, model, notifications, mail } =
      makeRevisionService();
    const result = await service.changeRejectedMenu(
      'menu-1',
      { scope: 'menu', recipeId: newRecipeId },
      chefId,
      'S001',
    );
    expect(result).toMatchObject({
      approvalStatus: 'pending',
      salesApprovalStatus: 'approved',
      sellingPricePerPax: 10000,
      sellingQuantity: 100,
      estimatedRevenue: 1000000,
      salesInputBy: 'Admin',
      salesApprovedBy: 'Manager',
    });
    expect(records[1].approvalStatus).toBe('approved');
    expect(records[0].groupSales).toEqual([
      {
        name: 'Regular',
        quantity: 100,
        sellingPricePerPax: 10000,
        estimatedRevenue: 1000000,
      },
    ]);
    const update = model.findOneAndUpdate.mock.calls[0][1] as Update;
    expect(update.$unset).not.toHaveProperty('sellingPricePerPax');
    expect(update.$unset).not.toHaveProperty('groupSales');
    expect(
      records.every(
        (record) =>
          record.financeCostStatus === 'pending' &&
          record.financeSalesStatus === 'pending',
      ),
    ).toBe(true);
    expect(notifications.createHierarchicalNotification).toHaveBeenCalledWith(
      chefId,
      expect.any(String),
      expect.stringContaining('Sales approval is preserved'),
      'S001',
      'unit.manager',
      'MENU_PRODUCTION_APPROVAL_REQUESTS',
      expect.any(Object),
    );
    expect(mail.notifyMenuProductionsReadyForApproval).toHaveBeenCalled();
    expect(mail.notifyMenuProductionsSubmitted).not.toHaveBeenCalled();
  });

  it('stops resubmission if the sales approval changed after the Chef loaded the recipe', async () => {
    const { service, model, notifications } = makeRevisionService();
    model.findOneAndUpdate.mockReturnValueOnce({
      lean: () => Promise.resolve(null),
    });
    await expect(
      service.changeRejectedMenu(
        'menu-1',
        { scope: 'menu', recipeId: newRecipeId },
        chefId,
        'S001',
      ),
    ).rejects.toThrow('sales approval changed');
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ salesApprovalStatus: 'approved' }),
      expect.any(Object),
      { returnDocument: 'after' },
    );
    expect(notifications.createHierarchicalNotification).not.toHaveBeenCalled();
  });

  it.each(['portion', 'group'] as const)(
    'requires updated sales when the approved sales basis changes: %s',
    async (scope) => {
      const { service, records, notifications, mail } = makeRevisionService();
      await service.changeRejectedMenu(
        'menu-1',
        scope === 'portion'
          ? { scope, portion: 125 }
          : { scope, group: 'Special' },
        chefId,
        'S001',
      );
      expect(
        records.every(
          (record) =>
            record.salesApprovalStatus === 'pending' &&
            record.sellingQuantity == null &&
            record.groupSales == null,
        ),
      ).toBe(true);
      expect(records[1].approvalStatus).toBe('approved');
      expect(notifications.createHierarchicalNotification).toHaveBeenCalledWith(
        chefId,
        'New Menu Production Sales Input',
        expect.any(String),
        'S001',
        'admin-site',
        'ADMIN_SITE_MENU_PRODUCTION_SALES',
        expect.any(Object),
      );
      expect(mail.notifyMenuProductionsSubmitted).toHaveBeenCalled();
      expect(mail.notifyMenuProductionsReadyForApproval).not.toHaveBeenCalled();
    },
  );

  it('does not treat unapproved sales as approved when a recipe is resubmitted', async () => {
    const { service, records, mail } = makeRevisionService('pending');
    await service.changeRejectedMenu(
      'menu-1',
      { scope: 'menu', recipeId: newRecipeId },
      chefId,
      'S001',
    );
    expect(records[0].salesApprovalStatus).toBe('pending');
    expect(records[0].sellingQuantity).toBeUndefined();
    expect(mail.notifyMenuProductionsSubmitted).toHaveBeenCalled();
  });
});

describe('MenuProductionsService SR quantity editing', () => {
  const setup = (
    quantities = [3, 7],
    pending = true,
    originalQuantities = quantities,
  ) => {
    const version = '2026-12-20T00:00:00.000Z';
    const menus = quantities.map((qty, index) => ({
      _id: `00000000000000000000000${index + 1}`,
      unitManagerId: undefined as string | null | undefined,
      site: 'SITE-A',
      productionCode: 'BATCH-1',
      productionDate: '2026-12-20',
      approvalStatus: 'pending',
      updatedAt: new Date(version),
      portion: 10,
      srQuantityOverrides: undefined as Record<string, number> | undefined,
      save: jest.fn().mockResolvedValue(undefined),
      toObject() {
        return this;
      },
    }));
    const sources = menus.map((menu, index) => ({
      menuId: menu._id,
      ingredientIndex: 0,
      qty: quantities[index],
      originalQty: originalQuantities[index],
      version,
      pending,
    }));
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn(),
    };
    const query = {
      session: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(menus),
      then: (resolve: (value: unknown) => void) =>
        Promise.resolve(menus).then(resolve),
    };
    const model = {
      db: { startSession: jest.fn().mockResolvedValue(session) },
      find: jest.fn().mockReturnValue(query),
      updateOne: jest
        .fn<Promise<{ modifiedCount: number }>, any[]>()
        .mockResolvedValue({ modifiedCount: 1 }),
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      findById: jest
        .fn()
        .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
    };
    const service = new MenuProductionsService(
      model as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const buildGroups = jest.spyOn(
      service as unknown as {
        buildGroupedStoreRequestsFromMenus: () => Promise<unknown>;
      },
      'buildGroupedStoreRequestsFromMenus',
    );
    buildGroups.mockResolvedValueOnce([
      {
        items: menus.map((menu, index) => ({
          id: menu._id,
          ingredients: [
            {
              ingredientType: 'IT',
              productCode: 'IT001',
              unitOfMeasures: 'KG',
              vendor: 'Vendor',
              price: 10,
              editSources: [sources[index]],
            },
          ],
        })),
      },
    ]);
    buildGroups.mockResolvedValueOnce([
      { items: menus.map((menu) => ({ id: menu._id, estimatedCost: 100 })) },
    ]);
    return { service, menus, sources, session, model };
  };

  it.each([undefined, null, '', '507f1f77bcf86cd799439011'])(
    'allows SR quantity editing for the site UM when assignment is %s',
    async (assignment) => {
      const { service, menus, sources, model } = setup();
      menus.forEach((menu) => {
        menu.unitManagerId = assignment;
      });
      await expect(
        service.editIngredientSrQty(
          { qty: 15, sources },
          'SITE-A',
          '507f1f77bcf86cd799439011',
        ),
      ).resolves.toEqual({ success: true });
      expect(model.updateOne).toHaveBeenCalled();
    },
  );

  it('rejects an explicit assignment to a different UM before writing quantities', async () => {
    const { service, menus, sources, model } = setup();
    menus[0].unitManagerId = '507f1f77bcf86cd799439012';
    await expect(
      service.editIngredientSrQty(
        { qty: 15, sources },
        'SITE-A',
        '507f1f77bcf86cd799439011',
      ),
    ).rejects.toThrow('assigned to another Unit Manager');
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it('restores exact original quantities after an adjustment has been rounded', async () => {
    const { service, menus, sources } = setup(
      [7.142857, 17.857143],
      true,
      [10, 25],
    );
    await service.editIngredientSrQty({ qty: 35, sources }, 'SITE-A');
    expect(menus.map((menu) => menu.srQuantityOverrides?.['0'])).toEqual([
      10, 25,
    ]);
  });

  it('uses original proportions when increasing a previously zeroed quantity', async () => {
    const { service, menus, sources } = setup([0, 0], true, [10, 25]);
    await service.editIngredientSrQty({ qty: 35, sources }, 'SITE-A');
    expect(menus.map((menu) => menu.srQuantityOverrides?.['0'])).toEqual([
      10, 25,
    ]);
  });

  it('keeps zero original contributors at zero while distributing rounding remainders', async () => {
    const { service, menus, sources } = setup([1, 1, 1, 0]);
    await service.editIngredientSrQty({ qty: 0.000002, sources }, 'SITE-A');
    expect(menus.map((menu) => menu.srQuantityOverrides?.['0'])).toEqual([
      0, 0.000001, 0.000001, 0,
    ]);
  });

  it('distributes a new total proportionally and persists every contributor on standalone MongoDB', async () => {
    const { service, menus, sources, model } = setup();
    await service.editIngredientSrQty({ qty: 15, sources }, 'SITE-A');
    expect(menus.map((menu) => menu.srQuantityOverrides?.['0'])).toEqual([
      4.5, 10.5,
    ]);
    expect(model.db.startSession).not.toHaveBeenCalled();
    const writes = model.updateOne.mock.calls;
    expect(
      writes
        .slice(0, 2)
        .every(
          (call) =>
            call[0].approvalStatus === 'pending' &&
            call[0].updatedAt instanceof Date,
        ),
    ).toBe(true);
    expect(writes[2][1].$set['srQuantityEdit.phase']).toBe('committed');
    expect(writes[3][0]._id).toBe(menus[1]._id);
    expect(writes[3][1].$set.srQuantityOverrides).toEqual({ '0': 10.5 });
    expect(writes[4][0]._id).toBe(menus[0]._id);
    expect(writes[4][1].$set.srQuantityOverrides).toEqual({ '0': 4.5 });
  });

  it('splits zero starting quantities evenly and preserves the requested rounded total', async () => {
    const { service, menus, sources } = setup([0, 0, 0]);
    await service.editIngredientSrQty({ qty: 1, sources }, 'SITE-A');
    expect(menus.map((menu) => menu.srQuantityOverrides?.['0'])).toEqual([
      0.333333, 0.333333, 0.333334,
    ]);
  });

  it('rejects a row with a contributor that is no longer pending', async () => {
    const { service, menus, sources } = setup([3, 7], false);
    await expect(
      service.editIngredientSrQty({ qty: 15, sources }, 'SITE-A'),
    ).rejects.toThrow('Menu changed');
    expect(menus.every((menu) => menu.save.mock.calls.length === 0)).toBe(true);
  });

  it('rejects stale versions before saving any menu', async () => {
    const { service, menus, sources } = setup();
    await expect(
      service.editIngredientSrQty(
        {
          qty: 15,
          sources: sources.map((source) => ({ ...source, version: 'stale' })),
        },
        'SITE-A',
      ),
    ).rejects.toThrow('Menu changed');
    expect(menus.every((menu) => menu.save.mock.calls.length === 0)).toBe(true);
  });
  it('releases staged locks without applying quantities if another menu changed during staging', async () => {
    const { service, sources, model } = setup();
    model.updateOne
      .mockResolvedValueOnce({ modifiedCount: 1 })
      .mockResolvedValueOnce({ modifiedCount: 0 });
    await expect(
      service.editIngredientSrQty({ qty: 15, sources }, 'SITE-A'),
    ).rejects.toThrow('Menu changed');
    expect(model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ 'srQuantityEdit.id': expect.any(String) }),
      { $unset: { srQuantityEdit: 1 } },
      { timestamps: false },
    );
    expect(
      model.updateOne.mock.calls.every(
        (call) => !call[1].$set?.srQuantityOverrides,
      ),
    ).toBe(true);
  });

  it('retains a committed journal after a write failure and resumes all targets with the anchor last', async () => {
    const { service, sources, model, menus } = setup();
    model.updateOne
      .mockResolvedValueOnce({ modifiedCount: 1 })
      .mockResolvedValueOnce({ modifiedCount: 1 })
      .mockResolvedValueOnce({ modifiedCount: 1 })
      .mockRejectedValueOnce(new Error('connection interrupted'));
    await expect(
      service.editIngredientSrQty({ qty: 15, sources }, 'SITE-A'),
    ).rejects.toThrow('connection interrupted');
    expect(model.updateMany).not.toHaveBeenCalled();
    const journal = model.updateOne.mock.calls[0][1].$set.srQuantityEdit;
    const resume = service as unknown as {
      finishSrQuantityEdit: (edit: unknown) => Promise<void>;
    };
    await resume.finishSrQuantityEdit({ ...journal, phase: 'committed' });
    const resumed = model.updateOne.mock.calls.slice(-2);
    expect(resumed[0][0]._id).toBe(menus[1]._id);
    expect(resumed[1][0]._id).toBe(menus[0]._id);
    expect(resumed[0][1].$set.srQuantityOverrides).toEqual({ '0': 10.5 });
  });

  it('keeps an active stage locked and releases an abandoned stage before allowing a retry', async () => {
    const { service, model, menus } = setup();
    const resume = service as unknown as {
      finishSrQuantityEdit: (edit: unknown) => Promise<void>;
    };
    const edit = {
      id: 'edit-1',
      anchorId: menus[0]._id,
      phase: 'preparing',
      startedAt: Date.now(),
    };
    await expect(resume.finishSrQuantityEdit(edit)).rejects.toThrow(
      'being saved',
    );
    expect(model.updateOne).not.toHaveBeenCalled();
    await resume.finishSrQuantityEdit({
      ...edit,
      startedAt: Date.now() - 61000,
    });
    expect(model.updateOne.mock.calls[0][1].$set['srQuantityEdit.phase']).toBe(
      'aborted',
    );
    expect(model.updateMany).toHaveBeenCalled();
    expect(model.updateOne.mock.calls[1][1]).toEqual({
      $unset: { srQuantityEdit: 1 },
    });
  });
});
