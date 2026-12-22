import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ timestamps: true })
export class BackupSettings {
  @Prop({ default: 'default', unique: true }) key: string;
  @Prop({ default: false }) enabled: boolean;
  @Prop({ default: '' }) email: string;
  @Prop({ default: 'all', enum: ['all', 'selected'] }) siteMode: string;
  @Prop({ type: [String], default: [] }) sites: string[];
  @Prop({ enum: ['daily', 'weekly', 'monthly'], default: 'daily' }) frequency:
    | 'daily'
    | 'weekly'
    | 'monthly';
  @Prop({ default: '00:00' }) time: string;
  @Prop({ default: 1, min: 0, max: 6 }) dayOfWeek: number;
  @Prop({ default: 1, min: 1, max: 31 }) dayOfMonth: number;
}
export const BackupSettingsSchema =
  SchemaFactory.createForClass(BackupSettings);

@Schema({ timestamps: true })
export class BackupRun {
  @Prop({ required: true, unique: true }) date: string;
  @Prop({ required: true }) email: string;
  @Prop({ default: 'preparing' }) status: string;
  @Prop({ default: '' }) error: string;
  @Prop({ default: '' }) summary: string;
  @Prop({ default: 0 }) recipeCount: number;
  @Prop({ default: 0 }) partCount: number;
}
export const BackupRunSchema = SchemaFactory.createForClass(BackupRun);

@Schema({ timestamps: true })
export class BackupPart {
  @Prop({ required: true }) date: string;
  @Prop({ required: true }) index: number;
  @Prop({ required: true }) filename: string;
  @Prop({ type: Buffer, required: true }) content: Buffer;
  @Prop({ default: false }) sent: boolean;
}
export const BackupPartSchema = SchemaFactory.createForClass(BackupPart);
BackupPartSchema.index({ date: 1, index: 1 }, { unique: true });
