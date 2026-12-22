import { Workbook } from 'exceljs';
import type {
  Recipe,
  RecipeIngredient,
} from '../recipes/schemas/recipe.schema';

export async function backupWorkbook(recipes: Recipe[]): Promise<Buffer> {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Recipes');
  sheet.columns = [28, 22, 12, 20, 45, 8, 10, 20, 55, 14, 14].map((width) => ({
    width,
  }));
  for (const recipe of recipes) {
    const header = sheet.addRow([
      'Recipe Name',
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
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF164E63' },
    };
    const ingredients: (RecipeIngredient | undefined)[] = recipe.ingredients
      ?.length
      ? recipe.ingredients
      : [undefined];
    ingredients.forEach((ingredient, index) => {
      sheet.addRow([
        ...(index === 0
          ? [
              recipe.name,
              recipe.category,
              recipe.portionSize,
              recipe.targetFoodCostPercentage,
              recipe.description,
            ]
          : ['', '', '', '', '']),
        ingredient ? index + 1 : '',
        ingredient?.ingredientType ?? '',
        ingredient?.productCode ?? '',
        ingredient?.name ?? '',
        ingredient?.prodQty ?? ingredient?.qty,
        ingredient?.prodUomCode ?? ingredient?.unitOfMeasures ?? '',
      ]);
    });
    sheet.addRow(['', '', '', '', '', 'Cooking Method']);
    recipe.cookingMethod?.forEach((step, index) =>
      sheet.addRow(['', '', '', '', '', '', '', index + 1, step]),
    );
    sheet.addRow([]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
