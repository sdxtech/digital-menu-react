import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { AppRole } from '../auth/roles.constants';
import { RecipesService } from '../recipes/recipes.service';
import {
  Recipe,
  RecipeSchema,
  type RecipeDocument,
} from '../recipes/schemas/recipe.schema';
import { MenuProductionsService } from './menu-productions.service';
import {
  MenuProduction,
  MenuProductionSchema,
  type MenuProductionDocument,
} from './schemas/menu-production.schema';
import {
  MenuProductionCodeCounter,
  MenuProductionCodeCounterSchema,
} from './schemas/menu-production-code-counter.schema';

const uri = process.env.SHARED_DRAFT_TEST_MONGO_URI;
const integration = uri ? describe : describe.skip;

integration('shared site drafts on MongoDB', () => {
  const site = 'draft-test-' + randomUUID();
  const chef = (id: string, assignedSite = site) => ({
    id,
    name: id.toUpperCase(),
    site: assignedSite,
    roles: [AppRole.Chef],
  });
  let db: Connection;
  let menus: Model<MenuProductionDocument>;
  let recipes: Model<RecipeDocument>;
  let menuService: MenuProductionsService;
  let recipeService: RecipesService;
  let recipeId: string;
  const users = {
    findNamesByIds: (ids: string[]) =>
      Promise.resolve(new Map(ids.map((id) => [id, id.toUpperCase()]))),
  };
  const sites = {
    findSummariesByCodes: () => Promise.resolve(new Map<string, string>()),
  };
  const notifications = {
    createHierarchicalNotification: jest.fn().mockResolvedValue(undefined),
  };
  const mail = {
    notifyMenuProductionsSubmitted: jest.fn().mockResolvedValue(undefined),
    notifyRecipeSubmitted: jest.fn().mockResolvedValue(undefined),
  };
  const row = (portion: number) => ({
    recipeId,
    group: 'Lunch',
    productionDate: '2026-12-09',
    cost: 0,
    portion,
    saveAsDraft: true,
  });

  beforeAll(async () => {
    db = await createConnection(uri!, {
      dbName: 'shared_draft_integration_tests',
      serverSelectionTimeoutMS: 5000,
    }).asPromise();
    menus = db.model(MenuProduction.name, MenuProductionSchema);
    recipes = db.model(Recipe.name, RecipeSchema);
    const counters = db.model(
      MenuProductionCodeCounter.name,
      MenuProductionCodeCounterSchema,
    );
    await Promise.all([menus.init(), recipes.init(), counters.init()]);
    menuService = new MenuProductionsService(
      menus,
      counters,
      recipes,
      users as never,
      notifications as never,
      mail as never,
      {} as never,
    );
    recipeService = new RecipesService(
      recipes,
      {} as never,
      {} as never,
      users as never,
      sites as never,
      {} as never,
      notifications as never,
      mail as never,
      {} as never,
      {} as never,
    );
    jest
      .spyOn(recipeService, 'getSettings')
      .mockResolvedValue({ targetFoodCostRequired: false });
    const reference = await recipes.create({
      name: 'Soup',
      category: 'Main',
      site,
      status: 'active',
      approvalStatus: 'approved',
      ingredients: [],
    });
    recipeId = reference._id.toString();
  });
  afterAll(async () => {
    if (db) {
      await Promise.all([
        menus.deleteMany({ site }),
        recipes.deleteMany({ site }),
      ]);
      await db.close();
    }
  });

  it('keeps the recipe author, last editor and winning submitter distinct', async () => {
    const draft = await recipes.create({
      name: 'Soup draft',
      category: 'Main',
      site,
      isDraft: true,
      createdBy: 'a',
      ingredients: [{ name: 'Rice', qty: 1 }],
    });
    const id = String(draft._id);
    expect((await recipeService.findDrafts(chef('b'))).items).toHaveLength(1);
    await expect(
      recipeService.findDraftById(id, chef('b', 'OTHER')),
    ).rejects.toThrow();
    await expect(
      recipeService.updateById(
        id,
        { name: 'Other', saveAsDraft: true },
        chef('b', 'OTHER'),
      ),
    ).rejects.toThrow();
    await expect(
      recipeService.deleteDraft(id, chef('b', 'OTHER')),
    ).rejects.toThrow();
    await expect(
      recipeService.submitDraft(id, chef('b', 'OTHER')),
    ).rejects.toThrow();
    await expect(recipeService.findDrafts(chef('b', ''))).rejects.toThrow();
    const edited = await recipeService.updateById(
      id,
      { name: 'Rice soup', saveAsDraft: true },
      chef('b'),
    );
    expect(edited).toMatchObject({ createdBy: 'a', lastEditedBy: 'b' });
    await expect(
      recipeService.updateById(
        id,
        {
          name: 'Stale',
          expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
          saveAsDraft: true,
        },
        chef('c'),
      ),
    ).rejects.toThrow('Draft changed');
    const results = await Promise.allSettled(
      ['c', 'd'].map((idChef) =>
        recipeService.submitDraft(
          id,
          chef(idChef),
          edited.updatedAt?.toISOString(),
        ),
      ),
    );
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(await recipes.findById(id).lean()).toMatchObject({
      createdBy: 'a',
      lastEditedBy: 'b',
      lastEditedAt: edited.lastEditedAt,
      submittedBy: ['c', 'd'][winner],
      submittedAt: expect.any(Date) as Date,
      isDraft: false,
    });
    await expect(
      recipeService.updateById(
        id,
        { name: 'Too late', saveAsDraft: true },
        chef('b'),
      ),
    ).rejects.toThrow();
  });

  it('keeps one two-row batch through competing saves and submissions', async () => {
    const initial = await menuService.createMany([row(1), row(2)], 'a', site);
    const code = initial[0].productionCode!;
    expect((await menuService.findDrafts('b', site)).items).toHaveLength(2);
    expect((await menuService.findDrafts('b', 'OTHER')).items).toHaveLength(0);
    await expect(menuService.findDrafts('b')).rejects.toThrow();
    await expect(menuService.deleteDraft(code, 'x', 'OTHER')).rejects.toThrow();
    await expect(
      menuService.replaceDraft(code, [row(3)], 'x', 'OTHER'),
    ).rejects.toThrow();
    await expect(
      menuService.submitDraftBatch(code, 'x', 'OTHER'),
    ).rejects.toThrow();
    const saves = await Promise.allSettled(
      ['b', 'c'].map((editor) =>
        menuService.replaceDraft(code, [row(3), row(4)], editor, site),
      ),
    );
    expect(
      saves.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const lastEditor = saves[0].status === 'fulfilled' ? 'b' : 'c';
    const drafts = await menus.find({ site, isDraft: true }).lean();
    expect(drafts).toHaveLength(2);
    expect(
      drafts.every(
        (draft) =>
          draft.createdBy === 'a' &&
          draft.lastEditedBy === lastEditor &&
          !draft.draftStage,
      ),
    ).toBe(true);
    const unchanged = await menuService.replaceDraft(
      drafts[0].productionCode!,
      [row(3), row(4)],
      'd',
      site,
    );
    expect(unchanged[0].lastEditedBy).toBe(lastEditor);
    const nextCode = unchanged[0].productionCode!;
    const submissions = await Promise.allSettled(
      ['e', 'f'].map((sender) =>
        menuService.submitDraftBatch(nextCode, sender, site),
      ),
    );
    expect(
      submissions.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const sender = submissions[0].status === 'fulfilled' ? 'e' : 'f';
    const records = await menus.find({ site, productionCode: nextCode }).lean();
    expect(records).toHaveLength(2);
    for (const record of records)
      expect(record).toMatchObject({
        createdBy: 'a',
        lastEditedBy: lastEditor,
        submittedBy: sender,
        isDraft: false,
      });
    expect(await menus.countDocuments({ site, isDraft: true })).toBe(0);
  });

  it('allows a site colleague to delete legacy drafts and a superadmin to work across sites', async () => {
    const legacy = await recipes.create({
      name: 'Old draft',
      isDraft: true,
      site,
      createdBy: 'original',
    });
    const admin = { id: 'admin', roles: [AppRole.Superadmin] };
    expect(
      (await recipeService.findDraftById(String(legacy._id), admin))
        .lastEditedBy,
    ).toBeUndefined();
    await recipeService.deleteDraft(String(legacy._id), chef('colleague'));
    await expect(
      recipeService.findDraftById(String(legacy._id), admin),
    ).rejects.toThrow();
    const original = await menuService.createMany([row(1), row(2)], 'a', site);
    const updated = await menuService.replaceDraft(
      original[0].productionCode!,
      [row(4)],
      'admin',
      undefined,
      undefined,
      true,
    );
    expect(updated[0]).toMatchObject({
      site,
      createdBy: 'a',
      lastEditedBy: 'admin',
    });
    await menuService.deleteDraft(
      updated[0].productionCode!,
      'colleague',
      site,
    );
    expect(await menus.countDocuments({ site, isDraft: true })).toBe(0);
  });

  it('finishes an interrupted submit on reload and keeps the authenticated submitter', async () => {
    const original = await menuService.createMany([row(1), row(2)], 'a', site);
    const code = original[0].productionCode!;
    const write = jest
      .spyOn(menus, 'updateMany')
      .mockRejectedValueOnce(new Error('interrupted'));
    try {
      await expect(
        menuService.submitDraftBatch(code, 'b', site),
      ).rejects.toThrow('interrupted');
    } finally {
      write.mockRestore();
    }
    await menuService.findDrafts('c', site);
    const records = await menus.find({ site, productionCode: code }).lean();
    expect(mail.notifyMenuProductionsSubmitted).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ productionCode: code }),
      ]),
      undefined,
    );
    expect(records).toHaveLength(2);
    expect(
      records.every(
        (record) =>
          !record.isDraft && record.submittedBy === 'b' && !record.lastEditedBy,
      ),
    ).toBe(true);
  });
});
