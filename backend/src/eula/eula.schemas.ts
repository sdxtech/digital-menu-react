import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { EulaContent } from './eula-content';

@Schema({ versionKey: false })
export class EulaVersion {
  @Prop({ type: Number })
  _id: number;

  @Prop({ required: true })
  title: string;

  @Prop({ required: true })
  body: string;

  @Prop({ type: Object })
  content?: EulaContent;

  @Prop({ required: true })
  publishedAt: Date;

  @Prop({ required: true })
  publishedBy: string;
}

@Schema({ versionKey: false })
export class EulaAcceptance {
  @Prop({ type: String })
  _id: string;

  @Prop({ required: true })
  userId: string;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  email: string;

  @Prop({ required: true })
  version: number;

  @Prop({ required: true })
  acceptedAt: Date;
}

export const EulaVersionSchema = SchemaFactory.createForClass(EulaVersion);
export const EulaAcceptanceSchema =
  SchemaFactory.createForClass(EulaAcceptance);
EulaAcceptanceSchema.index({ acceptedAt: -1, _id: -1 });
EulaAcceptanceSchema.index({ version: 1, acceptedAt: -1, _id: -1 });
