import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  OnModuleInit,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  InjectModel,
  MongooseModule,
  Prop,
  Schema,
  SchemaFactory,
} from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { AuthModule } from '../auth/auth.module';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AppRole } from '../auth/roles.constants';
import { RawMaterial, RawMaterialSchema } from './schemas/raw-material.schema';
import { nutrientNames } from './nutrition';

@Schema({ timestamps: true })
export class ProfileMaster {
  @Prop({ required: true, enum: ['nutrition', 'allergen'] }) kind: string;
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ required: true }) normalizedName: string;
  @Prop({ default: '' }) unit: string;
  @Prop({ default: true }) isActive: boolean;
  @Prop({ default: false }) isDeleted: boolean;
  @Prop({ type: [String], default: [] }) seedNames: string[];
}
const masterSchema = SchemaFactory.createForClass(ProfileMaster);
masterSchema.index({ kind: 1, normalizedName: 1 }, { unique: true });
class CreateMasterDto {
  @IsString() @IsNotEmpty() name: string;
  @IsOptional() @IsString() unit?: string;
}
class UpdateMasterDto {
  @IsOptional() @IsString() @IsNotEmpty() name?: string;
  @IsOptional() @IsString() unit?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
@Injectable()
export class ProfileMasterService implements OnModuleInit {
  constructor(
    @InjectModel(ProfileMaster.name)
    private readonly masters: Model<ProfileMaster>,
    @InjectModel(RawMaterial.name)
    private readonly materials: Model<RawMaterial>,
  ) {}
  async onModuleInit() {
    await this.masters.init();
    for (const name of nutrientNames) await this.seed('nutrition', name);
    const cursor = this.materials
      .find({ allergen: { $exists: true } })
      .select('allergen')
      .lean()
      .cursor();
    for await (const material of cursor) {
      for (const name of (material.allergen ?? '').split(/\r?\n/)) {
        if (name.trim()) await this.seed('allergen', name);
      }
    }
  }
  private async seed(kind: string, value: string) {
    const name = value.trim();
    try {
      const existing = await this.masters.findOne({
        kind,
        $or: [
          { normalizedName: name.toLowerCase() },
          { seedNames: name.toLowerCase() },
        ],
      });
      if (existing) {
        await this.masters.updateOne(
          { _id: existing._id },
          { $addToSet: { seedNames: name.toLowerCase() } },
        );
        return;
      }
      await this.masters.updateOne(
        { kind, normalizedName: name.toLowerCase() },
        {
          $setOnInsert: {
            kind,
            name,
            normalizedName: name.toLowerCase(),
            unit: '',
            isActive: true,
            seedNames: [name.toLowerCase()],
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  private checkKind(kind: string) {
    if (!['nutrition', 'allergen'].includes(kind))
      throw new NotFoundException();
  }
  list(kind: string) {
    this.checkKind(kind);
    return this.masters
      .find({ kind, isDeleted: { $ne: true } })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
  }
  async create(kind: string, dto: CreateMasterDto) {
    this.checkKind(kind);
    const name = dto.name.trim();
    if (!name || /[.$\n\r]/.test(name))
      throw new BadRequestException(
        'Enter a valid name without dots, dollar signs or line breaks.',
      );
    try {
      return await this.masters.create({
        kind,
        name,
        normalizedName: name.toLowerCase(),
        unit: kind === 'nutrition' ? (dto.unit?.trim() ?? '') : '',
        isActive: true,
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new BadRequestException('Name already exists.');
      throw error;
    }
  }
  async update(kind: string, id: string, dto: UpdateMasterDto) {
    this.checkKind(kind);
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid item ID.');
    const fields: Record<string, unknown> = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name || /[.$\n\r]/.test(name))
        throw new BadRequestException(
          'Enter a valid name without dots, dollar signs or line breaks.',
        );
      fields.name = name;
      fields.normalizedName = name.toLowerCase();
    }
    if (dto.isActive !== undefined) fields.isActive = dto.isActive;
    if (kind === 'nutrition' && dto.unit !== undefined)
      fields.unit = dto.unit.trim();
    const previous = await this.masters.findOne({
      kind,
      _id: id,
      isDeleted: { $ne: true },
    });
    if (!previous) throw new NotFoundException();
    try {
      const item = await this.masters.findOneAndUpdate(
        { kind, _id: id, isDeleted: { $ne: true } },
        { $set: fields, $addToSet: { seedNames: previous.normalizedName } },
        { new: true },
      );
      if (!item) throw new NotFoundException();
      return item;
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new BadRequestException('Name already exists.');
      throw error;
    }
  }
  async remove(kind: string, id: string) {
    this.checkKind(kind);
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid item ID.');
    const item = await this.masters.findOneAndUpdate(
      { kind, _id: id, isDeleted: { $ne: true } },
      { $set: { isDeleted: true, isActive: false } },
      { new: true },
    );
    if (!item) throw new NotFoundException();
    return { deleted: true };
  }
}
@Controller('profile-masters')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ProfileMasterController {
  constructor(private readonly service: ProfileMasterService) {}
  @Delete(':kind/:id')
  @Roles(AppRole.Superadmin)
  remove(@Param('kind') kind: string, @Param('id') id: string) {
    return this.service.remove(kind, id);
  }
  @Get(':kind') list(@Param('kind') kind: string) {
    return this.service.list(kind);
  }
  @Post(':kind')
  @Roles(AppRole.Superadmin)
  create(@Param('kind') kind: string, @Body() dto: CreateMasterDto) {
    return this.service.create(kind, dto);
  }
  @Patch(':kind/:id')
  @Roles(AppRole.Superadmin)
  update(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() dto: UpdateMasterDto,
  ) {
    return this.service.update(kind, id, dto);
  }
}
@Module({
  imports: [
    AuthModule,
    MongooseModule.forFeature([
      { name: ProfileMaster.name, schema: masterSchema },
      { name: RawMaterial.name, schema: RawMaterialSchema },
    ]),
  ],
  providers: [ProfileMasterService],
  controllers: [ProfileMasterController],
  exports: [ProfileMasterService],
})
export class ProfileMasterModule {}
