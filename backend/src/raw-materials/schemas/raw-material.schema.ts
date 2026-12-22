import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RawMaterialDocument = HydratedDocument<RawMaterial>;

export type RawMaterialSpecificConversion = {
  prodUomCode: string;
  srUomCode: string;
  conversionFactor: number;
};

@Schema({ timestamps: true })
export class RawMaterial {
  @Prop({ required: true, trim: true })
  productCode: string;

  @Prop({
    required: true,
    trim: true,
    lowercase: true,
    index: true,
    unique: true,
  })
  productCodeNormalized: string;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, trim: true })
  unitOfMeasures: string;

  @Prop({ trim: true })
  baseUnitOfMeasures?: string;

  @Prop({ type: Number })
  conversionFactor?: number;

  @Prop({
    type: [
      {
        _id: false,
        prodUomCode: { type: String, required: true, trim: true },
        srUomCode: { type: String, required: true, trim: true },
        conversionFactor: { type: Number, required: true },
      },
    ],
    default: [],
  })
  specificConversions: RawMaterialSpecificConversion[];

  @Prop({ trim: true })
  vendor?: string;

  @Prop({ trim: true })
  currency?: string;

  @Prop({ type: Number })
  minimumQuantity?: number;

  @Prop({ type: Number })
  price?: number;

  @Prop({ trim: true })
  category?: string;

  @Prop({ trim: true })
  allergen?: string;

  @Prop({ type: Map, of: Number })
  nutrition?: Record<string, number>;

  @Prop({ type: Map, of: String })
  nutritionUnits?: Record<string, string>;

  @Prop({ type: Map, of: String, default: {} })
  extraFields: Record<string, string>;
}

export const RawMaterialSchema = SchemaFactory.createForClass(RawMaterial);
RawMaterialSchema.index({ createdAt: -1 });
RawMaterialSchema.index({ name: 1 });
