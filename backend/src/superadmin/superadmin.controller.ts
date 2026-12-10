import { ExportCaptchaGuard } from '../auth/guards/export-captcha.guard';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AppRole } from '../auth/roles.constants';
import { MailService } from '../mail/mail.service';
import { EMAIL_LOGO_URL } from '../mail/mail.constants';
import { TestEmailDto } from '../mail/dto/test-email.dto';
import { MenuProductionsService } from '../menu-productions/menu-productions.service';
import { ExportStoreRequestsQueryDto } from './dto/export-store-requests.query.dto';

@Controller('superadmin')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SuperadminController {
  constructor(
    private readonly mail: MailService,
    private readonly menuProductions: MenuProductionsService,
  ) {}

  @Get('ping')
  @Roles(AppRole.Superadmin)
  ping() {
    return { ok: true };
  }

  @Post('test-email')
  @Roles(AppRole.Superadmin)
  testEmail(@Body() dto: TestEmailDto) {
    const logoUrl = EMAIL_LOGO_URL;
    return this.mail.enqueue({
      to: dto.to,
      subject: 'Test Email',
      text: 'Ini email test dari SPICES.',
      html: `<div style="font-family:Arial,sans-serif;max-width:640px;color:#0f172a"><img src="${logoUrl}" alt="SPICES" width="140" style="display:block;width:140px;max-width:100%;height:auto;margin:0 0 20px;border:0" /><p>Ini email test dari SPICES.</p><p style="margin-top:24px;color:#64748b;font-size:12px">Note : This is an automated notification from SPICES, please do not reply.</p><img src="${logoUrl}" alt="SPICES" width="140" style="display:block;width:140px;max-width:100%;height:auto;margin:16px 0 0;border:0" /></div>`,
      category: 'test',
    });
  }

  @Get('store-requests/sites')
  @Roles(AppRole.Superadmin)
  async listStoreRequestSites() {
    return {
      items: await this.menuProductions.listStoreRequestSites(),
    };
  }

  @Get('store-requests/export')
  @UseGuards(ExportCaptchaGuard)
  @Roles(AppRole.Superadmin)
  async exportStoreRequests(@Query() query: ExportStoreRequestsQueryDto) {
    const selectedSites = Array.from(
      new Set(
        (query.sites ?? query.site ?? '')
          .split(',')
          .map((site) => site.trim())
          .filter(Boolean),
      ),
    );

    const startDate = query.startDate?.trim();
    const endDate = query.endDate?.trim();

    if ((startDate && !endDate) || (!startDate && endDate)) {
      throw new BadRequestException(
        'startDate and endDate must be provided together.',
      );
    }
    if (startDate && endDate && startDate > endDate) {
      throw new BadRequestException(
        'startDate must be before or equal to endDate.',
      );
    }

    const requestQuery: {
      startDate?: string;
      endDate?: string;
    } = {};
    if (startDate && endDate) {
      requestQuery.startDate = startDate;
      requestQuery.endDate = endDate;
    }

    const items = selectedSites.length
      ? (
          await Promise.all(
            selectedSites.map(async (site) => {
              const result = await this.menuProductions.buildStoreRequestGroups(
                requestQuery,
                site,
              );
              return (result.items ?? []).map((group) => ({ ...group, site }));
            }),
          )
        )
          .flat()
          .sort((a, b) =>
            a.date === b.date
              ? a.site.localeCompare(b.site)
              : a.date.localeCompare(b.date),
          )
      : ((await this.menuProductions.buildStoreRequestGroups(requestQuery))
          .items ?? []);

    return { items };
  }
}
