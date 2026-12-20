import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  Put,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AppRole, ALL_APP_ROLES } from '../auth/roles.constants';
import { getUserSiteScope } from '../auth/site-scope';
import type { AuthenticatedRequest } from '../auth/types/authenticated-request.type';
import { CancelPendingMenuProductionBatchDto } from './dto/cancel-pending-menu-production-batch.dto';
import { CancelStoreRequestBatchDto } from './dto/cancel-store-request-batch.dto';
import { ChangeRejectedMenuProductionDto } from './dto/change-rejected-menu-production.dto';
import { CreateMenuProductionDto } from './dto/create-menu-production.dto';
import { CreateMenuProductionBulkDto } from './dto/create-menu-production-bulk.dto';
import { DeleteMenuProductionBatchDto } from './dto/delete-menu-production-batch.dto';
import {
  EditMenuProductionSalesDto,
  RejectMenuProductionSalesDto,
  MenuProductionSalesBatchDto,
} from './dto/menu-production-sales-action.dto';
import { FulfillStoreRequestBatchDto } from './dto/fulfill-store-request-batch.dto';
import { ListMenuProductionsQueryDto } from './dto/list-menu-productions.query.dto';
import { RejectMenuProductionDto } from './dto/reject-menu-production.dto';
import { UpdateMenuProductionSalesDetailsDto } from './dto/update-menu-production-sales-details.dto';
import { UpdateMenuProductionBatchSalesDetailsDto } from './dto/update-menu-production-batch-sales-details.dto';
import { MenuProductionsService } from './menu-productions.service';

@Controller('menu-productions')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MenuProductionsController {
  constructor(private readonly menuProductions: MenuProductionsService) {}

  @Post()
  @Roles(AppRole.Chef, AppRole.Superadmin)
  create(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateMenuProductionDto,
  ) {
    this.requireCreateUnitManager(req, dto.unitManagerId);
    return this.menuProductions.create(
      dto,
      this.resolveCreateChef(req, dto.chefId),
      this.resolveCreateSite(req, dto.site),
      this.resolveAssistedBy(req),
    );
  }

  @Post('bulk')
  @Roles(AppRole.Chef, AppRole.Superadmin)
  createBulk(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateMenuProductionBulkDto,
  ) {
    const requestedSites = Array.from(
      new Set(
        (dto.items ?? [])
          .map((item) => item.site?.trim())
          .filter((site): site is string => Boolean(site)),
      ),
    );
    if (requestedSites.length > 1) {
      throw new BadRequestException(
        'Bulk menu production can only target one site at a time.',
      );
    }
    const requestedChefIds = this.getUniqueRequestValues(
      dto.items ?? [],
      'chefId',
    );
    if (requestedChefIds.length > 1) {
      throw new BadRequestException(
        'Bulk menu production can only target one chef at a time.',
      );
    }
    const requestedUnitManagerIds = this.getUniqueRequestValues(
      dto.items ?? [],
      'unitManagerId',
    );
    if (requestedUnitManagerIds.length > 1) {
      throw new BadRequestException(
        'Bulk menu production can only target one unit manager at a time.',
      );
    }
    this.requireCreateUnitManager(req, requestedUnitManagerIds[0]);

    return this.menuProductions.createMany(
      dto.items ?? [],
      this.resolveCreateChef(req, requestedChefIds[0]),
      this.resolveCreateSite(req, requestedSites[0]),
      this.resolveAssistedBy(req),
    );
  }

  @Patch('drafts/sync-costs')
  @Roles(AppRole.Superadmin)
  syncDraftCosts() {
    return this.menuProductions.syncDraftCosts();
  }

  @Get('drafts')
  @Roles(AppRole.Chef, AppRole.Superadmin)
  drafts(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListMenuProductionsQueryDto = {},
  ) {
    return this.menuProductions.findDrafts(
      req.user.sub,
      getUserSiteScope(req.user),
      req.user.roles?.includes(AppRole.Superadmin),
      ...(query.page || query.limit ? [query] : []),
    );
  }

  @Delete('drafts/:productionCode')
  @Roles(AppRole.Chef, AppRole.Superadmin)
  deleteDraft(
    @Req() req: AuthenticatedRequest,
    @Param('productionCode') productionCode: string,
  ) {
    return this.menuProductions.deleteDraft(
      productionCode,
      req.user.sub,
      getUserSiteScope(req.user),
      req.user.roles?.includes(AppRole.Superadmin),
    );
  }

  @Put('drafts/:productionCode')
  @Roles(AppRole.Chef, AppRole.Superadmin)
  replaceDraft(
    @Req() req: AuthenticatedRequest,
    @Param('productionCode') productionCode: string,
    @Body() dto: CreateMenuProductionBulkDto,
  ) {
    return this.menuProductions.replaceDraft(
      productionCode,
      dto.items ?? [],
      req.user.sub,
      getUserSiteScope(req.user),
      this.resolveAssistedBy(req),
      req.user.roles?.includes(AppRole.Superadmin),
    );
  }

  @Patch('drafts/:productionCode/submit')
  @Roles(AppRole.Chef, AppRole.Superadmin)
  submitDraft(
    @Req() req: AuthenticatedRequest,
    @Param('productionCode') productionCode: string,
  ) {
    return this.menuProductions.submitDraftBatch(
      productionCode,
      req.user.sub,
      getUserSiteScope(req.user),
      req.user.roles?.includes(AppRole.Superadmin),
    );
  }

  // BACKEND LOGIC: store-request aggregation lives here (qty multiplier + summary)
  @Get('store-requests')
  @Roles(...ALL_APP_ROLES)
  storeRequests(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListMenuProductionsQueryDto,
  ) {
    if (
      query.financeApprovalStatus &&
      query.view !== 'records-all' &&
      query.view !== 'records'
    ) {
      throw new ForbiddenException(
        'Finance approval status filter is only available for production records.',
      );
    }
    if (
      req.user.roles?.includes(AppRole.FinanceController) &&
      query.view !== 'finance-approval' &&
      query.view !== 'records-all'
    ) {
      throw new ForbiddenException(
        'Finance controllers can only view their approval queue and records.',
      );
    }
    return this.menuProductions.buildStoreRequestGroups(
      query,
      this.resolveQuerySite(req, query.site),
      this.resolveUnitManagerAssignmentScope(req),
      req.user.roles?.includes(AppRole.UnitManager) ||
        (req.user.roles?.includes(AppRole.Superadmin) &&
          query.approvalStatus === 'pending' &&
          !query.salesInput),
      ...(req.user.roles?.includes(AppRole.FinanceController)
        ? [req.user.sub]
        : []),
    );
  }

  // BACKEND LOGIC: timeline grouping + approval stats for production menus.
  @Get('timeline')
  @Roles(...ALL_APP_ROLES.filter((role) => role !== AppRole.FinanceController))
  timeline(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListMenuProductionsQueryDto,
  ) {
    return this.menuProductions.buildTimeline(
      query,
      this.resolveQuerySite(req, query.site),
      this.resolveUnitManagerAssignmentScope(req),
    );
  }

  @Get('finance-sites')
  @Roles(AppRole.FinanceController)
  financeSites(@Req() req: AuthenticatedRequest) {
    return this.menuProductions.financeSites(req.user.sub);
  }

  @Get()
  @Roles(...ALL_APP_ROLES.filter((role) => role !== AppRole.FinanceController))
  list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListMenuProductionsQueryDto,
  ) {
    return this.menuProductions.findAll(
      query,
      this.resolveQuerySite(req, query.site),
      this.resolveUnitManagerAssignmentScope(req),
    );
  }

  @Delete('batch')
  @Roles(AppRole.Superadmin)
  deleteBatch(
    @Req() req: AuthenticatedRequest,
    @Body() dto: DeleteMenuProductionBatchDto,
  ) {
    return this.menuProductions.deleteBatch(dto, getUserSiteScope(req.user));
  }

  @Patch('fulfill-batch')
  @Roles(AppRole.Storekeeper, AppRole.Superadmin)
  fulfillBatch(
    @Req() req: AuthenticatedRequest,
    @Body() dto: FulfillStoreRequestBatchDto,
  ) {
    return this.menuProductions.fulfillStoreRequestBatch(
      dto,
      getUserSiteScope(req.user),
      req.user.name || req.user.email,
      { allowStatusOverride: req.user.roles?.includes(AppRole.Superadmin) },
    );
  }

  @Patch('cancel-batch')
  @Roles(AppRole.Storekeeper, AppRole.Superadmin)
  cancelBatch(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CancelStoreRequestBatchDto,
  ) {
    return this.menuProductions.cancelStoreRequestBatch(
      dto,
      getUserSiteScope(req.user),
      req.user.name || req.user.email,
      { allowStatusOverride: req.user.roles?.includes(AppRole.Superadmin) },
    );
  }

  @Patch('cancel-pending-batch')
  @Roles(AppRole.Chef, AppRole.Superadmin)
  cancelPendingBatch(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CancelPendingMenuProductionBatchDto,
  ) {
    return this.menuProductions.cancelPendingMenuProductionBatch(
      dto,
      getUserSiteScope(req.user),
    );
  }

  @Patch('batch/ingredient-sr-qty')
  @Roles(AppRole.UnitManager, AppRole.Superadmin)
  editIngredientSrQty(
    @Req() req: AuthenticatedRequest,
    @Body()
    dto: {
      qty: number;
      sources: Array<{
        menuId: string;
        ingredientIndex: number;
        qty: number;
        version: string;
      }>;
    },
  ) {
    return this.menuProductions.editIngredientSrQty(
      dto,
      getUserSiteScope(req.user),
      this.resolveUnitManagerAssignmentScope(req),
    );
  }

  @Patch(':id/approve')
  @Roles(AppRole.UnitManager, AppRole.Superadmin)
  approve(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.menuProductions.setApprovalStatus(
      id,
      'approved',
      getUserSiteScope(req.user),
      req.user.name || req.user.email,
      this.resolveUnitManagerAssignmentScope(req),
    );
  }

  @Patch('batch/finance-approve')
  @Roles(AppRole.FinanceController)
  approveFinanceBatch(
    @Req() req: AuthenticatedRequest,
    @Body() dto: MenuProductionSalesBatchDto,
  ) {
    return this.menuProductions.reviewFinanceBatch(
      dto.menuProductionIds,
      'approved',
      req.user.sub,
      req.user.name || req.user.email,
    );
  }

  @Patch('batch/finance-reject')
  @Roles(AppRole.FinanceController)
  rejectFinanceBatch(
    @Req() req: AuthenticatedRequest,
    @Body() dto: RejectMenuProductionSalesDto,
  ) {
    return this.menuProductions.reviewFinanceBatch(
      dto.menuProductionIds,
      'rejected',
      req.user.sub,
      req.user.name || req.user.email,
      dto.reason,
    );
  }

  @Patch(':id/finance-approve-cost')
  @Roles(AppRole.FinanceController)
  approveFinanceCost(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.menuProductions.reviewFinanceCost(
      id,
      'approved',
      req.user.sub,
      req.user.name || req.user.email,
    );
  }

  @Patch(':id/finance-reject-cost')
  @Roles(AppRole.FinanceController)
  rejectFinanceCost(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: RejectMenuProductionDto,
  ) {
    return this.menuProductions.reviewFinanceCost(
      id,
      'rejected',
      req.user.sub,
      req.user.name || req.user.email,
      dto.reason,
    );
  }

  @Patch('batch/finance-approve-sales')
  @Roles(AppRole.FinanceController)
  approveFinanceSales(
    @Req() req: AuthenticatedRequest,
    @Body() dto: MenuProductionSalesBatchDto,
  ) {
    return this.menuProductions.reviewFinanceSales(
      dto.menuProductionIds,
      'approved',
      req.user.sub,
      req.user.name || req.user.email,
    );
  }

  @Patch('batch/finance-reject-sales')
  @Roles(AppRole.FinanceController)
  rejectFinanceSales(
    @Req() req: AuthenticatedRequest,
    @Body() dto: RejectMenuProductionSalesDto,
  ) {
    return this.menuProductions.reviewFinanceSales(
      dto.menuProductionIds,
      'rejected',
      req.user.sub,
      req.user.name || req.user.email,
      dto.reason,
    );
  }

  @Patch(':id/change-rejected-menu')
  @Roles(AppRole.Chef)
  changeRejectedMenu(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: ChangeRejectedMenuProductionDto,
  ) {
    return this.menuProductions.changeRejectedMenu(
      id,
      dto,
      req.user.sub,
      getUserSiteScope(req.user),
    );
  }

  @Patch(':id/reject')
  @Roles(AppRole.UnitManager, AppRole.Superadmin)
  reject(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: RejectMenuProductionDto,
  ) {
    return this.menuProductions.setApprovalStatus(
      id,
      'rejected',
      getUserSiteScope(req.user),
      req.user.name || req.user.email,
      this.resolveUnitManagerAssignmentScope(req),
      dto.reason,
    );
  }

  @Patch('batch/edit-sales')
  @Roles(AppRole.Superadmin)
  editSales(
    @Req() req: AuthenticatedRequest,
    @Body() dto: EditMenuProductionSalesDto,
  ) {
    return this.menuProductions.editSalesBatch(
      dto,
      getUserSiteScope(req.user),
      this.resolveSalesInputActor(req),
    );
  }

  @Patch('batch/approve-sales')
  @Roles(AppRole.Superadmin, AppRole.UnitManager)
  approveSales(
    @Req() req: AuthenticatedRequest,
    @Body() dto: MenuProductionSalesBatchDto,
  ) {
    return this.menuProductions.approveSalesBatch(
      dto.menuProductionIds,
      getUserSiteScope(req.user),
      { id: req.user.sub, name: this.resolveSalesInputActor(req) },
      this.resolveUnitManagerAssignmentScope(req),
    );
  }

  @Patch('batch/reject-sales')
  @Roles(AppRole.Superadmin, AppRole.UnitManager)
  rejectSales(
    @Req() req: AuthenticatedRequest,
    @Body() dto: RejectMenuProductionSalesDto,
  ) {
    return this.menuProductions.rejectSalesBatch(
      dto,
      getUserSiteScope(req.user),
      { id: req.user.sub, name: this.resolveSalesInputActor(req) },
      this.resolveUnitManagerAssignmentScope(req),
    );
  }

  @Patch('batch/sales-details')
  @Roles(AppRole.AdminSite, AppRole.Superadmin)
  updateBatchSalesDetails(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateMenuProductionBatchSalesDetailsDto,
  ) {
    return this.menuProductions.updateBatchSalesDetails(
      dto.productionCode,
      dto,
      getUserSiteScope(req.user),
      this.resolveSalesInputActor(req),
    );
  }

  @Patch(':id/sales-details')
  @Roles(AppRole.AdminSite, AppRole.Superadmin)
  updateSalesDetails(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateMenuProductionSalesDetailsDto,
  ) {
    return this.menuProductions.updateSalesDetails(
      id,
      dto,
      getUserSiteScope(req.user),
      this.resolveSalesInputActor(req),
    );
  }

  private resolveSalesInputActor(req: AuthenticatedRequest) {
    return (
      req.user.name?.trim() || req.user.email?.trim() || req.user.sub?.trim()
    );
  }

  @Patch(':id/store-request')
  @Roles(AppRole.Chef, AppRole.Superadmin)
  markStoreRequested(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.menuProductions.setStoreRequestStatus(
      id,
      'requested',
      getUserSiteScope(req.user),
    );
  }

  @Patch(':id/fulfill')
  @Roles(AppRole.Storekeeper, AppRole.Superadmin)
  markStoreFulfilled(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.menuProductions.setStoreRequestStatus(
      id,
      'fulfilled',
      getUserSiteScope(req.user),
      req.user.name || req.user.email,
    );
  }

  private resolveCreateSite(req: AuthenticatedRequest, requestedSite?: string) {
    const siteScope = getUserSiteScope(req.user);
    if (siteScope) return siteScope;

    const normalizedSite = requestedSite?.trim();
    if (!normalizedSite) {
      throw new BadRequestException('Menu production requires a site.');
    }
    return normalizedSite;
  }

  private resolveCreateChef(
    req: AuthenticatedRequest,
    requestedChefId?: string,
  ) {
    const siteScope = getUserSiteScope(req.user);
    if (siteScope) return req.user.sub;

    const normalizedChefId = requestedChefId?.trim();
    if (!normalizedChefId) {
      throw new BadRequestException('Menu production requires a chef.');
    }
    return normalizedChefId;
  }

  private resolveAssistedBy(req: AuthenticatedRequest) {
    const siteScope = getUserSiteScope(req.user);
    return siteScope ? undefined : req.user.sub;
  }

  private requireCreateUnitManager(
    req: AuthenticatedRequest,
    requestedUnitManagerId?: string,
  ) {
    const siteScope = getUserSiteScope(req.user);
    if (siteScope) return;

    if (!requestedUnitManagerId?.trim()) {
      throw new BadRequestException('Menu production requires a unit manager.');
    }
  }

  private resolveQuerySite(req: AuthenticatedRequest, requestedSite?: string) {
    if (req.user.roles?.includes(AppRole.FinanceController)) {
      return requestedSite?.trim() || undefined;
    }
    if (req.user.roles?.includes(AppRole.Executive)) {
      const assignedSites = Array.from(
        new Set([req.user.site, ...(req.user.sites ?? [])]),
      )
        .map((site) => site?.trim())
        .filter((site): site is string => Boolean(site));
      const requested = requestedSite?.trim();
      if (!requested) return req.user.site?.trim() || assignedSites[0];

      const assignedSite = assignedSites.find(
        (site) => site.toLowerCase() === requested.toLowerCase(),
      );
      if (!assignedSite) {
        throw new ForbiddenException(
          'The selected site is not assigned to this Executive.',
        );
      }
      return assignedSite;
    }

    const siteScope = getUserSiteScope(req.user);
    if (siteScope) return siteScope;
    return requestedSite?.trim() || undefined;
  }

  private resolveUnitManagerAssignmentScope(req: AuthenticatedRequest) {
    if (req.user.roles?.includes(AppRole.Superadmin)) return undefined;
    return req.user.roles?.includes(AppRole.UnitManager)
      ? req.user.sub
      : undefined;
  }

  private getUniqueRequestValues(
    items: CreateMenuProductionDto[],
    key: 'chefId' | 'unitManagerId',
  ) {
    return Array.from(
      new Set(
        items
          .map((item) => item[key]?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }
}
