import { RawMaterialsService } from './raw-materials.service';
import { ProfileMasterService } from './profile-master';

describe('Master edit and delete', () => {
  const id = '507f1f77bcf86cd799439011';
  const setup = () => {
    const masters = {
      findOne: jest.fn().mockResolvedValue({ normalizedName: 'energy' }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: id }),
    };
    return { masters, service: new ProfileMasterService(masters as never, {} as never) };
  };
  it('renames a nutrient and preserves its seed identity across restarts', async () => {
    const { masters, service } = setup();
    await service.update('nutrition', id, { name: ' Calories ', unit: ' kcal ' });
    expect(masters.findOneAndUpdate).toHaveBeenCalledWith(
      { kind: 'nutrition', _id: id, isDeleted: { $ne: true } },
      { $set: { name: 'Calories', normalizedName: 'calories', unit: 'kcal' }, $addToSet: { seedNames: 'energy' } },
      { new: true },
    );
  });
  it('reports duplicate names without applying a rename', async () => {
    const { masters, service } = setup();
    masters.findOneAndUpdate.mockRejectedValue({ code: 11000 });
    await expect(service.update('allergen', id, { name: 'Milk' })).rejects.toThrow('Name already exists.');
  });
  it('hides and deactivates deleted items while retaining their seed identity', async () => {
    const { masters, service } = setup();
    await expect(service.remove('allergen', id)).resolves.toEqual({ deleted: true });
    expect(masters.findOneAndUpdate).toHaveBeenCalledWith(
      { kind: 'allergen', _id: id, isDeleted: { $ne: true } },
      { $set: { isDeleted: true, isActive: false } }, { new: true },
    );
  });
  it('rejects blank names and invalid IDs', async () => {
    const { service } = setup();
    await expect(service.update('allergen', id, { name: ' ' })).rejects.toThrow('valid name');
    await expect(service.remove('nutrition', 'invalid')).rejects.toThrow('Invalid item ID');
  });
});

describe('Ingredient master selections', () => {
  const input = () => ({
    productCode: 'X',
    name: 'Sample',
    unitOfMeasures: 'KG',
    nutrition: { Energy: 0 },
    nutritionUnits: { Energy: 'wrong' },
    allergen: 'Milk',
  });
  function setup(existing = false, active = true) {
    const save = jest.fn();
    const previous = {
      nutrition: { Energy: 0 },
      nutritionUnits: { Energy: 'legacy' },
      allergen: 'Milk',
    };
    const item = { productCodeNormalized: 'x', toObject: () => previous, save };
    const model = {
      findById: jest.fn().mockResolvedValue(item),
      findOneAndUpdate: jest.fn().mockResolvedValue({}),
      create: jest.fn(),
    };
    const master = {
      list: jest.fn((kind: string) =>
        Promise.resolve(
          kind === 'nutrition'
            ? [{ name: 'Energy', unit: 'kcal', isActive: active }]
            : [{ name: 'Milk', isActive: active }],
        ),
      ),
    };
    const service = new RawMaterialsService(
      model as never,
      {} as never,
      {} as never,
      {} as never,
      master as never,
    );
    return { service, model, item, save, existing };
  }
  it('uses master units and retains zero quantities for new selections', async () => {
    const { service, model } = setup();
    await service.create(input());
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.anything(),
      {
        $set: expect.objectContaining({
          nutrition: { Energy: 0 },
          nutritionUnits: { Energy: 'kcal' },
        }),
      },
      expect.anything(),
    );
  });
  it('rejects newly selected inactive items before writing', async () => {
    const { service, model } = setup(false, false);
    await expect(service.create(input())).rejects.toThrow('inactive');
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('preserves existing inactive items and their historical unit', async () => {
    const { service, item, save } = setup(true, false);
    await service.updateById('id', input());
    expect(item).toEqual(
      expect.objectContaining({ nutritionUnits: { Energy: 'legacy' } }),
    );
    expect(save).toHaveBeenCalled();
  });
  it('allows all nutrients and allergens to be removed', async () => {
    const { service, item } = setup(true, false);
    await service.updateById('id', {
      ...input(),
      nutrition: {},
      nutritionUnits: {},
      allergen: '',
    });
    expect(item).toEqual(
      expect.objectContaining({
        nutrition: {},
        nutritionUnits: {},
        allergen: '',
      }),
    );
  });
});
