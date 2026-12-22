import {
  Body,
  Controller,
  Get,
  Module,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AppRole } from '../auth/roles.constants';
import { Recipe, RecipeSchema } from '../recipes/schemas/recipe.schema';
import { Site, SiteSchema } from '../sites/schemas/site.schema';
import {
  BackupPart,
  BackupPartSchema,
  BackupRun,
  BackupRunSchema,
  BackupSettings,
  BackupSettingsSchema,
} from './recipe-backup.schema';
import { RecipeBackupService } from './recipe-backup.service';
import { BackupTargetDto, UpdateBackupDto } from './recipe-backup.dto';

@Controller('superadmin/recipe-backup')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(AppRole.Superadmin)
class RecipeBackupController {
  constructor(private readonly service: RecipeBackupService) {}
  @Get() get() {
    return this.service.getSettings();
  }
  @Put() save(@Body() dto: UpdateBackupDto) {
    return this.service.saveSettings(dto);
  }
  @Post('send-now') sendNow(@Body() dto: BackupTargetDto) {
    return this.service.sendNow(dto);
  }
}

@Module({
  imports: [
    AuthModule,
    MongooseModule.forFeature([
      { name: Recipe.name, schema: RecipeSchema },
      { name: Site.name, schema: SiteSchema },
      { name: BackupSettings.name, schema: BackupSettingsSchema },
      { name: BackupRun.name, schema: BackupRunSchema },
      { name: BackupPart.name, schema: BackupPartSchema },
    ]),
  ],
  controllers: [RecipeBackupController],
  providers: [RecipeBackupService],
})
export class RecipeBackupModule {}
