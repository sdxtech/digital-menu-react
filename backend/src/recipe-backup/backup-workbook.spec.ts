import { Workbook } from 'exceljs';
import { backupWorkbook } from './backup-workbook';
import { backupDate } from './recipe-backup.service';
import { RecipesService } from '../recipes/recipes.service';
import { Recipe } from '../recipes/schemas/recipe.schema';

describe('recipe backup format', () => {
  it('round trips multiple recipes through the bulk import parser', async () => {
    const recipes = [
      {
        name: 'Soup',
        category: 'Main',
        portionSize: 10,
        targetFoodCostPercentage: 30,
        description: 'Fresh soup',
        cookingMethod: ['Boil water', 'Add vegetables'],
        ingredients: [
          {
            ingredientType: 'IT',
            productCode: '0012',
            name: 'Carrot',
            prodQty: 2.5,
            prodUomCode: 'KG',
          },
        ],
      },
      {
        name: 'Rice',
        category: 'Side',
        portionSize: 5,
        cookingMethod: ['Steam'],
        ingredients: [
          {
            ingredientType: 'NMP',
            name: 'Water',
            prodQty: 1,
            prodUomCode: 'L',
          },
        ],
      },
    ] as Recipe[];
    const workbook = new Workbook();
    await workbook.xlsx.load(await backupWorkbook(recipes));
    const service = Object.create(RecipesService.prototype) as RecipesService;
    Object.defineProperty(service, 'getSettings', {
      value: () => Promise.resolve({ targetFoodCostRequired: false }),
    });
    Object.defineProperty(service, 'prepareImportedRecipe', {
      value: (record: unknown) => Promise.resolve(record),
    });
    const parsed = await service['parseImportWorksheet'](
      workbook.worksheets[0],
      'SITE-A',
    );
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0]).toMatchObject(recipes[0]);
    expect(parsed.records[1]).toMatchObject(recipes[1]);
  });

  it('uses the Jakarta calendar date across midnight', () => {
    expect(backupDate(new Date('2026-12-22T16:59:59Z'))).toBe('2026-12-22');
    expect(backupDate(new Date('2026-12-22T17:00:00Z'))).toBe('2026-12-23');
  });
});
