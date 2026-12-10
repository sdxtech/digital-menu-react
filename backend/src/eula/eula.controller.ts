import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { AllowPendingEula } from '../auth/decorators/allow-pending-eula.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AppRole } from '../auth/roles.constants';
import type { AuthenticatedRequest } from '../auth/types/authenticated-request.type';
import {
  AcceptEulaDto,
  EulaAcceptancesQuery,
  PublishEulaDto,
} from './eula.dto';
import { EulaPdfService } from './eula-pdf.service';
import { EulaService } from './eula.service';

@Controller('eula')
@UseGuards(JwtAuthGuard)
@AllowPendingEula()
export class EulaController {
  constructor(private readonly eula: EulaService) {}

  @Get('status')
  @Header('Cache-Control', 'no-store')
  status(@Req() req: AuthenticatedRequest) {
    return this.eula.status(req.user.sub);
  }

  @Post('accept')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  accept(@Req() req: AuthenticatedRequest, @Body() input: AcceptEulaDto) {
    return this.eula.accept(req.user.sub, input.version);
  }
}

@Controller('superadmin/eula')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(AppRole.Superadmin)
export class SuperadminEulaController {
  constructor(
    private readonly eula: EulaService,
    private readonly pdf: EulaPdfService,
  ) {}

  @Get('versions')
  @Header('Cache-Control', 'no-store')
  versions() {
    return this.eula.listVersions();
  }

  @Post('versions')
  publish(@Req() req: AuthenticatedRequest, @Body() input: PublishEulaDto) {
    return this.eula.publish(req.user.sub, input);
  }

  @Get('acceptances')
  @Header('Cache-Control', 'private, no-store')
  acceptances(@Query() query: EulaAcceptancesQuery) {
    return this.eula.listAcceptances(query);
  }

  @Get('acceptances/:id/pdf')
  @Header('Cache-Control', 'private, no-store')
  async download(@Param('id') id: string) {
    const { acceptance, version } = await this.eula.acceptanceWithVersion(id);
    const pdf = await this.pdf.build(acceptance, version);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="eula-v${version._id}-acceptance.pdf"`,
    });
  }
}
