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
    await workbook.xlsx.load(
      Uint8Array.from(await backupWorkbook(recipes, 'Michelin')).buffer,
    );
    const sheet = workbook.worksheets[0];
    expect(sheet.name).toBe('Sheet1');
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Recipe Name',
      'Site',
      'Category',
      'Base Pax',
      'Target Food Cost %',
      'Description',
      'No',
      'Type',
      'Product Code',
      'Name',
      'Prod Qty',
      'Prod UOM',
    ]);
    expect(sheet.getCell('B2').value).toBe('Michelin');
    expect(sheet.getCell('I2').value).toBe('0012');
    expect(sheet.getCell('A4').master.address).toBe('A2');
    expect(sheet.getCell('H4').master.address).toBe('G3');
    expect(sheet.getCell('G3').value).toBe('Cooking Method');
    expect(sheet.getCell('I3').value).toBe(1);
    expect(sheet.getCell('J3').value).toBe('Boil water');
    expect(sheet.getCell('A7').value).toBe('Recipe Name');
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

  it('handles recipes without ingredients or cooking steps', async () => {
    const workbook = new Workbook();
    await workbook.xlsx.load(
      Uint8Array.from(
        await backupWorkbook([
          { name: 'Empty', site: 'SITE-A', ingredients: [], cookingMethod: [] },
          { name: 'Next', site: 'SITE-A', ingredients: [] },
        ] as unknown as Recipe[]),
      ).buffer,
    );
    const sheet = workbook.worksheets[0];
    expect(sheet.getCell('A2').value).toBe('Empty');
    expect(sheet.getCell('B2').value).toBe('SITE-A');
    expect(sheet.getCell('A5').value).toBe('Recipe Name');
    expect(sheet.getCell('A6').value).toBe('Next');
    expect(sheet.getColumn(7).values).not.toContain('Cooking Method');
  });

  it('uses the Jakarta calendar date across midnight', () => {
    expect(backupDate(new Date('2026-12-22T16:59:59Z'))).toBe('2026-12-22');
    expect(backupDate(new Date('2026-12-22T17:00:00Z'))).toBe('2026-12-23');
  });
});
