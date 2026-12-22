export const nutrientNames = [
  'Energy',
  'Protein',
  'Fat',
  'Carbohydrate',
  'Sodium',
  'Glucose',
  'Calcium',
  'Magnesium',
  'Vitamin A',
  'Vitamin E',
  'Vitamin B1',
  'Vitamin B2',
  'Vitamin B6',
  'Vitamin C',
  'Cholesterol',
  'Water',
  'Potassium',
  'Carotene',
  'Dietary Fiber',
  'Alcohol',
  'PUFA',
  'Phosphorus',
  'Iron',
  'Zinc',
  'Fructose',
  'Galactose',
  'Sucrose',
] as const

export type Nutrition<T = number> = Partial<Record<string, T>>

export type ProfileMaster = { _id: string; name: string; unit: string; isActive: boolean }
