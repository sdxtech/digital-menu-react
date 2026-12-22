import ExcelJS from 'exceljs';
import { nutrientNames } from './nutrition';
import { RawMaterialsService } from './raw-materials.service';
import { RawMaterialsController } from './raw-materials.controller';
import { AppRole } from '../auth/roles.constants';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';

describe('Raw material Excel export', () => {
  const materials = Array.from({ length: 125 }, (_, index) => ({
    productCode: String(index).padStart(5, '0'),
    name: index === 0 ? 'Rice (premium)' : `Material ${index}`,
    vendor: index === 0 ? undefined : 'Master vendor',
    unitOfMeasures: 'KG',
    price: index === 1 ? undefined : index,
    nutrition: index === 0 ? { Energy: 0, Protein: 2.5 } : undefined,
  }));

  const setup = () => {
    const close = jest.fn().mockResolvedValue(undefined);
    const model = {
      find: jest.fn((filter: { $or?: Record<string, RegExp>[] }) => ({
        select: () => ({
          sort: () => ({
            lean: () => ({
              cursor: () => ({
                close,
                async *[Symbol.asyncIterator]() {
                  for (const item of materials) {
                    if (
                      !filter.$or ||
                      filter.$or.some((part) =>
                        Object.entries(part).some(([key, pattern]) =>
                          pattern.test(item[key as 'name' | 'productCode']),
                        ),
                      )
                    ) {
                      yield await Promise.resolve(item);
                    }
                  }
                },
              }),
            }),
          }),
        }),
      })),
    };
    return {
      close,
      service: new RawMaterialsService(
        model as never,
        {} as never,
        {} as never,
        {} as never,
      ),
    };
  };

  it('exports beyond one page with text codes, zero prices and blank missing values', async () => {
    const { service, close } = setup();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await service.exportExcel());
    const sheet = workbook.worksheets[0];
    expect(sheet.rowCount).toBe(126);
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Product Code',
      'Name',
      'Vendor',
      'Unit of Measures',
      'Price',
      'Category',
      'Allergen',
      ...nutrientNames,
    ]);
    expect(sheet.getCell('A2').value).toBe('00000');
    expect(sheet.getCell('C2').value).toBe('');
    expect(sheet.getCell('E2').value).toBe(0);
    expect(sheet.getCell('E3').value).toBeNull();
    expect(close).toHaveBeenCalled();
    expect(sheet.getCell('H2').value).toBe(0);
    expect(sheet.getCell('I2').value).toBe(2.5);
    expect(sheet.getCell('H3').value).toBeNull();
  });

  it.each(['Rice (premium)', '00000'])(
    'filters literal name or code %s',
    async (search) => {
      const { service } = setup();
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await service.exportExcel(search));
      expect(workbook.worksheets[0].rowCount).toBe(2);
      expect(workbook.worksheets[0].getCell('A2').value).toBe('00000');
    },
  );

  it('returns headers when no materials match', async () => {
    const { service } = setup();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await service.exportExcel('missing'));
    expect(workbook.worksheets[0].rowCount).toBe(1);
  });

  it('restricts the export route to superadmin', () => {
    const handler = Object.getOwnPropertyDescriptor(
      RawMaterialsController.prototype,
      'exportExcel',
    )?.value as object;
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
      AppRole.Superadmin,
    ]);
  });
});
