import { Workbook } from 'exceljs';
import type {
  Recipe,
  RecipeIngredient,
} from '../recipes/schemas/recipe.schema';

export async function backupWorkbook(
  recipes: Recipe[],
  siteName?: string,
): Promise<Buffer> {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  sheet.properties.defaultRowHeight = 14.5;
  sheet.columns = [
    27.36, 27.36, 12.27, 9.73, 18.82, 23.27, 8.18, 12.45, 13.63, 132.09, 9,
    10.36,
  ].map((width) => ({
    width,
  }));
  for (const recipe of recipes) {
    const header = sheet.addRow([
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
    header.font = { name: 'Calibri', size: 11 };
    header.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFB4C6E7' },
    };
    const firstRow = header.number + 1;
    const ingredients: (RecipeIngredient | undefined)[] = recipe.ingredients
      ?.length
      ? recipe.ingredients
      : [undefined];
    ingredients.forEach((ingredient, index) => {
      sheet.addRow([
        ...(index === 0
          ? [
              recipe.name,
              siteName ?? recipe.site ?? '',
              recipe.category,
              recipe.portionSize,
              recipe.targetFoodCostPercentage,
              recipe.description,
            ]
          : ['', '', '', '', '', '']),
        ingredient ? index + 1 : '',
        ingredient?.ingredientType ?? '',
        ingredient?.productCode ?? '',
        ingredient?.name ?? '',
        ingredient?.prodQty ?? ingredient?.qty,
        ingredient?.prodUomCode ?? ingredient?.unitOfMeasures ?? '',
      ]);
    });
    const methodStart = sheet.rowCount + 1;
    recipe.cookingMethod?.forEach((step, index) => {
      const row = sheet.addRow([
        '',
        '',
        '',
        '',
        '',
        '',
        index === 0 ? 'Cooking Method' : '',
        '',
        index + 1,
        step,
      ]);
      // Include explicit line breaks and wrapped lines in the row height.
      const lines = step
        .split(/\r\n|\r|\n/)
        .reduce(
          (total, line) => total + Math.max(1, Math.ceil(line.length / 120)),
          0,
        );
      row.height = Math.min(409, Math.max(14.5, lines * 14.5));
    });
    const lastRow = sheet.rowCount;
    for (let row = header.number; row <= lastRow; row += 1) {
      for (let column = 1; column <= 12; column += 1) {
        const cell = sheet.getCell(row, column);
        cell.font = { name: 'Calibri', size: row === header.number ? 11 : 10 };
        cell.border = {
          top: { style: 'thin' },
          bottom: { style: 'thin' },
          left: { style: 'thin' },
          right: { style: 'thin' },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: column === 10 ? 'left' : 'center',
          wrapText: column === 6 || column === 10,
        };
      }
    }
    header.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let column = 1; column <= 6; column += 1) {
      if (lastRow > firstRow)
        sheet.mergeCells(firstRow, column, lastRow, column);
    }
    if (recipe.cookingMethod?.length) {
      sheet.mergeCells(methodStart, 7, lastRow, 8);
      sheet.getCell(methodStart, 7).fill = header.getCell(1).fill;
    }
    sheet.addRow([]);
    sheet.addRow([]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
