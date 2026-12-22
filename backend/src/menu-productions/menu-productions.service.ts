import { sameDraftValue } from '../common/draft-value';
import {
  productionBatchPagePipeline,
  type ProductionBatchPage,
} from './production-batch-page';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model, Types, type ClientSession } from 'mongoose';
import { InventoryService } from '../inventory/inventory.service';
import { RawMaterialsService } from '../raw-materials/raw-materials.service';
import { resolveProductionQuantity } from './production-quantity';
import { CancelPendingMenuProductionBatchDto } from './dto/cancel-pending-menu-production-batch.dto';
import { CancelStoreRequestBatchDto } from './dto/cancel-store-request-batch.dto';
import { ChangeRejectedMenuProductionDto } from './dto/change-rejected-menu-production.dto';
import { CreateMenuProductionDto } from './dto/create-menu-production.dto';
import { DeleteMenuProductionBatchDto } from './dto/delete-menu-production-batch.dto';
import {
  EditMenuProductionSalesDto,
  RejectMenuProductionSalesDto,
} from './dto/menu-production-sales-action.dto';
import { UpdateMenuProductionSalesDetailsDto } from './dto/update-menu-production-sales-details.dto';
import { UpdateMenuProductionBatchSalesDetailsDto } from './dto/update-menu-production-batch-sales-details.dto';
import {
  FulfillStoreRequestBatchDto,
  FulfillStoreRequestBatchItemDto,
} from './dto/fulfill-store-request-batch.dto';
import { ListMenuProductionsQueryDto } from './dto/list-menu-productions.query.dto';
import { Recipe, RecipeDocument } from '../recipes/schemas/recipe.schema';
import {
  MenuProductionCodeCounter,
  MenuProductionCodeCounterDocument,
} from './schemas/menu-production-code-counter.schema';
import {
  ApprovalStatus,
  MenuProduction,
  MenuProductionDocument,
  type DraftBatchChange,
  type SrQuantityEdit,
  MenuProductionIngredientVendor,
  MenuProductionGroupSale,
  StoreRequestStatus,
} from './schemas/menu-production.schema';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WorkflowMailService } from '../mail/workflow-mail.service';
import { SitesService } from '../sites/sites.service';

type StoreRequestIngredient = {
  editSources?: Array<{
    menuId: string;
    ingredientIndex: number;
    qty: number;
    originalQty: number;
    version: string;
    pending: boolean;
  }>;
  ingredientType?: 'IT' | 'NMP';
  productCode: string;
  name: string;
  unitOfMeasures: string;
  qty: number;
  prodQty?: number;
  prodUomCode?: string;
  vendor?: string;
  vendorSite?: string;
  price?: number;
  ingredientCost?: number;
  plannedIngredientCost?: number;
};

type StoreFulfillmentIngredient = {
  productCode: string;
  name: string;
  unitOfMeasures: string;
  plannedQty: number;
  actualQty: number;
  varianceQty: number;
  vendor?: string;
  vendorSite?: string;
  price?: number;
  ingredientCost?: number;
  plannedIngredientCost?: number;
  actualIngredientCost?: number;
  plannedPrice?: number;
  actualPrice?: number;
  variancePrice?: number;
  reason?: string;
};

type StoreRequestFulfillment = {
  status: 'fulfilled' | 'cancelled';
  completedBy?: string;
  completedAt?: string;
  note?: string;
  items: StoreFulfillmentIngredient[];
};

type StoreRequestMenu = {
  costCalculationVersion?: number;
  id: string;
  site?: string;
  productionCode?: string;
  createdByName?: string;
  lastEditedByName?: string;
  lastEditedAt?: Date;
  submittedByName?: string;
  reviewedBy?: string;
  submittedAt?: string;
  approvedAt?: string;
  recipeId?: string;
  recipeCode?: string;
  recipeVersion?: number;
  menuName: string;
  clientId?: string;
  clientName?: string;
  category: string;
  group?: string;
  portion: number;
  cost?: number;
  estimatedCost?: number;
  estimatedCostPerPax?: number;
  sellingPricePerPax?: number;
  sellingQuantity?: number;
  estimatedRevenue?: number;
  groupSales?: MenuProductionGroupSale[];
  salesInputBy?: string;
  salesApprovalStatus?: ApprovalStatus;
  salesApprovedBy?: string;
  salesRejectionReason?: string;
  salesRejectedBy?: string;
  salesRejectedAt?: string;
  productionDate: string;
  approvalStatus: ApprovalStatus;
  financeApprovalRequired?: boolean;
  financeCostStatus?: ApprovalStatus;
  financeSalesStatus?: ApprovalStatus;
  financeCostReviewedBy?: string;
  financeSalesReviewedBy?: string;
  financeReviewReason?: string;
  rejectionReason?: string;
  storeRequestStatus: StoreRequestStatus;
  portionSize: number;
  ingredients: StoreRequestIngredient[];
  missingRecipe: boolean;
  fulfilledBy?: string;
  fulfilledAt?: string;
  cancelledBy?: string;
  cancelledAt?: string;
  cancellationReason?: string;
};

type StoreRequestGroup = {
  site?: string;
  siteName?: string;
  date: string;
  productionCode?: string;
  items: StoreRequestMenu[];
  summary: StoreRequestIngredient[];
  missingRecipes: string[];
  fulfillment?: StoreRequestFulfillment;
};

type TimelineGroup = {
  date: string;
  productionCode?: string;
  items: Array<{
    id: string;
    productionCode?: string;
    recipeId?: string;
    recipeCode?: string;
    recipeVersion?: number;
    menuName: string;
    clientName?: string;
    category: string;
    portion: number;
    cost?: number;
    approvalStatus: ApprovalStatus;
    reviewedBy?: string;
  }>;
};

type TimelineStats = {
  approved: number;
  pending: number;
  rejected: number;
  total: number;
};

type EligibleRecipe = {
  id: string;
  recipeCode?: string;
  version: number;
  name: string;
  category: string;
  portionSize?: number;
  ingredients?: Array<{
    ingredientType?: 'IT' | 'NMP';
    productCode?: string;
    name?: string;
    unitOfMeasures?: string;
    qty?: number;
    prodQty?: number;
    prodUomCode?: string;
    priceUom?: number;
    foodCost?: number;
    priceSourceSite?: string;
    priceSource?: 'manual' | 'pricelist';
  }>;
};

const MENU_PRODUCTION_CODE_PREFIX = 'MPR';
const MENU_PRODUCTION_CODE_MIN_DIGITS = 4;
const MENU_PRODUCTION_CODE_COUNTER_KEY = 'menu_production_code';
const QUANTITY_DECIMAL_PLACES = 6;

@Injectable()
export class MenuProductionsService implements OnModuleInit {
  private readonly logger = new Logger(MenuProductionsService.name);

  constructor(
    @InjectModel(MenuProduction.name)
    private readonly menuProductionModel: Model<MenuProductionDocument>,
    @InjectModel(MenuProductionCodeCounter.name)
    private readonly menuProductionCodeCounterModel: Model<MenuProductionCodeCounterDocument>,
    @InjectModel(Recipe.name)
    private readonly recipeModel: Model<RecipeDocument>,
    private readonly users: UsersService,
    private readonly notificationsService: NotificationsService, // ðŸŒŸ ADDED SAFELY HERE
    private readonly workflowMail: WorkflowMailService,
    private readonly rawMaterials: RawMaterialsService,
    @Optional() private readonly sites?: SitesService,
    @Optional() private readonly inventory?: InventoryService,
  ) {}

  private async financeSnapshot(site: string) {
    const settings = (await this.sites?.findSummariesByCodes([site]))?.get(
      site.trim().toUpperCase(),
    );
    return settings?.financeApprovalEnabled
      ? {
          financeApprovalRequired: true,
          financeControllerIds: settings.financeControllerIds,
          financeCostStatus: 'pending' as ApprovalStatus,
          financeSalesStatus: 'pending' as ApprovalStatus,
        }
      : {};
  }

  private async enrollPendingFinanceProductions(
    site: string,
    batchFilter: Record<string, unknown> = {},
  ) {
    const finance = await this.financeSnapshot(site);
    if (!finance.financeApprovalRequired) return;

    // Submitted batches adopt Finance when enabled, until dispatched to Storekeeper.
    // Existing Finance decisions remain intact, including approved legacy batches.
    const result = await this.menuProductionModel.updateMany(
      {
        ...batchFilter,
        site,
        isDraft: { $ne: true },
        storeRequestStatus: 'not-requested',
        financeApprovalRequired: { $ne: true },
        storeFulfillmentCompletedAt: { $exists: false },
        'storeFulfillmentItems.0': { $exists: false },
      },
      { $set: finance },
    );
    return result.matchedCount > 0;
  }

  private errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  private toMailRecord(record: {
    _id?: unknown;
    id?: unknown;
    productionCode?: unknown;
    menuName?: unknown;
    productionDate?: unknown;
    site?: unknown;
    createdBy?: unknown;
    unitManagerId?: unknown;
    approvalStatus?: unknown;
    financeReviewReason?: string;
  }) {
    return {
      id: this.textValue(record._id ?? record.id),
      productionCode: this.textValue(record.productionCode),
      menuName: this.textValue(record.menuName),
      productionDate: this.textValue(record.productionDate),
      site: this.textValue(record.site),
      createdBy: this.textValue(record.createdBy),
      unitManagerId: this.textValue(record.unitManagerId),
      approvalStatus: record.approvalStatus as
        | 'pending'
        | 'approved'
        | 'rejected'
        | undefined,
      financeReviewReason: record.financeReviewReason,
    };
  }

  private dispatchMenuProductionSubmissionNotifications(
    records: Array<Parameters<MenuProductionsService['toMailRecord']>[0]>,
    deduplicationContext?: string,
  ) {
    const mailRecords = records.map((record) => this.toMailRecord(record));
    const byProductionCode = new Map<string, (typeof mailRecords)[number]>();
    mailRecords.forEach((record) => {
      if (
        record.productionCode &&
        !byProductionCode.has(record.productionCode)
      ) {
        byProductionCode.set(record.productionCode, record);
      }
    });
    byProductionCode.forEach((record) => {
      this.notificationsService
        .createHierarchicalNotification(
          record.createdBy || 'system',
          'New Menu Production Sales Input',
          `A new production batch (${record.productionCode}) is awaiting selling price and pax calculation input.`,
          record.site || 'global',
          'admin-site',
          'ADMIN_SITE_MENU_PRODUCTION_SALES',
          { productionCode: record.productionCode },
        )
        .catch((error) =>
          this.logger.error(
            `Admin Site sales input notification failed: ${this.errorMessage(error)}`,
          ),
        );
    });
    void this.workflowMail
      .notifyMenuProductionsSubmitted(mailRecords, deduplicationContext)
      .catch((error) =>
        this.logger.error(
          `Menu production submission email failed: ${this.errorMessage(error)}`,
        ),
      );
  }

  private isSalesApproved(
    record: Partial<
      Pick<MenuProduction, 'salesApprovalStatus' | 'approvalStatus'>
    >,
  ) {
    // Older completed approvals had no separate sales decision.
    return (
      record.salesApprovalStatus === 'approved' ||
      (record.salesApprovalStatus == null &&
        record.approvalStatus === 'approved')
    );
  }

  private async finalizeMenuProductionBatchReview(record: {
    _id?: unknown;
    id?: unknown;
    productionCode?: string;
    site?: string;
  }) {
    const batchFilter: Record<string, unknown> = record.productionCode
      ? {
          productionCode: record.productionCode,
          ...(record.site ? { site: record.site } : {}),
        }
      : { _id: record._id ?? record.id };
    if (record.site) {
      await this.enrollPendingFinanceProductions(record.site, batchFilter);
    }
    const reviewedBatch = await this.menuProductionModel
      .find(batchFilter)
      .select({
        productionCode: 1,
        menuName: 1,
        productionDate: 1,
        site: 1,
        createdBy: 1,
        unitManagerId: 1,
        approvalStatus: 1,
        salesApprovalStatus: 1,
        financeApprovalRequired: 1,
        financeCostStatus: 1,
        financeSalesStatus: 1,
        financeControllerIds: 1,
        financeReviewReason: 1,
      })
      .lean();
    const pendingCount = reviewedBatch.filter(
      (item) => item.approvalStatus === 'pending',
    ).length;
    const rejectedCount = reviewedBatch.filter(
      (item) => item.approvalStatus === 'rejected',
    ).length;
    const approvedCount = reviewedBatch.filter(
      (item) => item.approvalStatus === 'approved',
    ).length;
    const isComplete = reviewedBatch.length > 0 && pendingCount === 0;
    const allApproved =
      isComplete &&
      rejectedCount === 0 &&
      approvedCount === reviewedBatch.length &&
      reviewedBatch.every((item) => this.isSalesApproved(item));
    const readyForStore =
      allApproved &&
      reviewedBatch.every(
        (item) =>
          !item.financeApprovalRequired ||
          (item.financeCostStatus === 'approved' &&
            item.financeSalesStatus === 'approved'),
      );
    // A returned batch must receive a fresh Finance decision after manager review.
    if (
      allApproved &&
      reviewedBatch.some(
        (item) =>
          item.financeCostStatus === 'rejected' ||
          item.financeSalesStatus === 'rejected',
      )
    ) {
      await this.menuProductionModel.updateMany(batchFilter, {
        $set: { financeCostStatus: 'pending', financeSalesStatus: 'pending' },
      });
    }

    if (isComplete) {
      await this.menuProductionModel.updateMany(batchFilter, {
        $set: {
          storeRequestStatus: readyForStore ? 'requested' : 'not-requested',
        },
        ...(!allApproved
          ? {
              $unset: {
                fulfilledBy: 1,
                storeFulfillmentItems: 1,
                storeFulfillmentCompletedAt: 1,
                storeFulfillmentNote: 1,
                storeCancelledBy: 1,
                storeCancelledAt: 1,
                storeCancellationReason: 1,
              },
            }
          : {}),
      });
    }

    return {
      records: reviewedBatch.map((item) => this.toMailRecord(item)),
      isComplete,
      allApproved,
      readyForStore,
      financeControllerIds: Array.from(
        new Set(
          reviewedBatch.flatMap((item) => item.financeControllerIds ?? []),
        ),
      ),
      approvedCount,
      rejectedCount,
    };
  }

  private textValue(value: unknown) {
    if (value === undefined || value === null) return '';
    if (typeof value === 'string') return value;
    if (
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'bigint'
    ) {
      return String(value);
    }
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Types.ObjectId) return value.toString();
    if (typeof value === 'object') {
      const text = (value as { toString?: () => string }).toString?.();
      return text && text !== '[object Object]' ? text : '';
    }
    return '';
  }

  private roundQuantity(value: number) {
    if (!Number.isFinite(value)) return 0;
    return Number(value.toFixed(QUANTITY_DECIMAL_PLACES));
  }

  private normalizeRecipeVersion(value: unknown) {
    const version = Number(value);
    return Number.isInteger(version) && version >= 1 ? version : 1;
  }

  private resolveMenuSnapshot(
    input: CreateMenuProductionDto,
    recipe: EligibleRecipe,
  ) {
    return {
      menuName: input.menuName?.trim() || recipe.name,
      category: input.category?.trim() || recipe.category,
    };
  }

  private async resolveProductionPrices(
    input: CreateMenuProductionDto,
    recipe: EligibleRecipe,
    site: string,
    requests = new Map<
      string,
      ReturnType<RawMaterialsService['findVendorPrices']>
    >(),
  ): Promise<CreateMenuProductionDto> {
    const submitted = this.normalizeIngredientVendors(input.ingredientVendors);
    const ingredientVendors = await Promise.all(
      (recipe.ingredients ?? []).map(async (ingredient, ingredientIndex) => {
        const productCode = ingredient.productCode?.trim() ?? '';
        const name = ingredient.name?.trim() ?? '';
        const unitOfMeasures = ingredient.unitOfMeasures?.trim() ?? '';
        const entered = this.findIngredientVendor(
          submitted,
          ingredientIndex,
          productCode,
          name,
          unitOfMeasures,
        );
        if (ingredient.ingredientType === 'NMP')
          return {
            ...entered,
            ingredientIndex,
            productCode,
            name,
            unitOfMeasures,
            price: entered?.price ?? ingredient.priceUom,
          };
        const key = JSON.stringify([site, productCode.toLowerCase()]);
        let request = requests.get(key);
        if (!request) {
          request = this.rawMaterials.findVendorPrices({
            productCode,
            site,
            ownSiteOnly: true,
          });
          requests.set(key, request);
        }
        const options = (await request).filter(
          (option) =>
            option.unitOfMeasures?.trim().toUpperCase() ===
            unitOfMeasures.toUpperCase(),
        );
        const selected =
          options.find(
            (option) =>
              entered?.vendor &&
              option.vendor?.trim().toLowerCase() ===
                entered.vendor.trim().toLowerCase(),
          ) ??
          options.reduce<(typeof options)[number] | undefined>(
            (best, option) =>
              !best || (option.price ?? -1) > (best.price ?? -1)
                ? option
                : best,
            undefined,
          );
        const localPrice = selected?.price;
        const price =
          localPrice != null && Number.isFinite(localPrice) && localPrice > 0
            ? localPrice
            : entered?.price;
        if (
          !input.saveAsDraft &&
          !(price != null && Number.isFinite(price) && price > 0)
        ) {
          throw new BadRequestException(
            `Enter a price greater than 0 for ingredient ${name || productCode}.`,
          );
        }
        return {
          ingredientIndex,
          productCode,
          name,
          unitOfMeasures,
          vendor: selected?.vendor || entered?.vendor,
          site: selected ? site : entered?.site,
          currency: selected?.currency ?? entered?.currency,
          minimumQuantity:
            selected?.minimumQuantity ?? entered?.minimumQuantity,
          price: price ?? 0,
        };
      }),
    );
    return { ...input, ingredientVendors };
  }

  private calculateMenuProductionCostSnapshot(
    input: CreateMenuProductionDto,
    recipe: EligibleRecipe,
    costCalculationVersion?: number,
  ) {
    const selectedVendors = this.normalizeIngredientVendors(
      input.ingredientVendors,
    );
    const portionSize =
      Number.isFinite(Number(recipe.portionSize)) &&
      Number(recipe.portionSize) > 0
        ? Number(recipe.portionSize)
        : 1;
    const portion =
      Number.isFinite(Number(input.portion)) && Number(input.portion) > 0
        ? Number(input.portion)
        : 0;
    const multiplier = portionSize > 0 ? portion / portionSize : 0;
    let estimatedTotalCost = 0;
    let hasCost = false;

    const ingredientVendors = (recipe.ingredients ?? []).map(
      (ingredient, ingredientIndex) => {
        const productCode = ingredient.productCode?.trim() ?? '';
        const name = ingredient.name?.trim() ?? '';
        const unitOfMeasures = ingredient.unitOfMeasures?.trim() ?? '';
        const baseQty = Number(ingredient.qty);
        const scaledQty = (Number.isFinite(baseQty) ? baseQty : 0) * multiplier;
        const qty =
          costCalculationVersion === 2
            ? this.roundQuantity(scaledQty)
            : scaledQty;
        const selectedVendor = this.findIngredientVendor(
          selectedVendors,
          ingredientIndex,
          productCode,
          name,
          unitOfMeasures,
        );
        const vendorPrice = Number(selectedVendor?.price);
        const priceUom = Number(ingredient.priceUom);
        const foodCost = Number(ingredient.foodCost);
        const requiresManualPrice =
          ingredient.ingredientType !== 'NMP' &&
          (ingredient.priceSource === 'manual' ||
            priceUom === 0 ||
            Boolean(selectedVendor && !Number.isFinite(vendorPrice)));
        if (
          requiresManualPrice &&
          !(Number.isFinite(vendorPrice) && vendorPrice > 0) &&
          !input.saveAsDraft
        ) {
          throw new BadRequestException(
            `Enter a new price greater than 0 for ingredient ${name || productCode}.`,
          );
        }
        if (
          ingredient.priceSourceSite &&
          !Number.isFinite(vendorPrice) &&
          !input.saveAsDraft
        ) {
          throw new BadRequestException(
            `Local price is required for ingredient ${name || productCode}. Corporate reference prices cannot be used as operational prices.`,
          );
        }
        const unitPrice = Number.isFinite(vendorPrice)
          ? vendorPrice
          : ingredient.priceSourceSite || requiresManualPrice
            ? undefined
            : Number.isFinite(priceUom)
              ? priceUom
              : Number.isFinite(foodCost) &&
                  Number.isFinite(baseQty) &&
                  baseQty > 0
                ? foodCost / baseQty
                : undefined;
        if (
          ingredient.ingredientType !== 'NMP' &&
          !input.saveAsDraft &&
          !(
            unitPrice !== undefined &&
            Number.isFinite(unitPrice) &&
            unitPrice > 0
          )
        ) {
          throw new BadRequestException(
            `Enter a price greater than 0 for ingredient ${name || productCode}.`,
          );
        }
        const ingredientCost =
          unitPrice !== undefined
            ? costCalculationVersion === 2
              ? qty * unitPrice
              : this.roundQuantity(qty * unitPrice)
            : undefined;

        if (ingredientCost !== undefined) {
          estimatedTotalCost += ingredientCost;
          hasCost = true;
        }

        return {
          ingredientIndex,
          productCode,
          name,
          unitOfMeasures,
          vendor: selectedVendor?.vendor,
          site: selectedVendor?.site,
          currency: selectedVendor?.currency,
          minimumQuantity: selectedVendor?.minimumQuantity,
          price: unitPrice,
          ingredientCost,
        };
      },
    );

    const estimatedTotal = hasCost
      ? costCalculationVersion === 2
        ? estimatedTotalCost
        : this.roundQuantity(estimatedTotalCost)
      : undefined;
    const estimatedPerPax =
      estimatedTotal !== undefined && portion > 0
        ? this.roundQuantity(estimatedTotal / portion)
        : undefined;

    return {
      ingredientVendors: this.normalizeIngredientVendors(ingredientVendors),
      estimatedTotalCost: estimatedTotal,
      estimatedCostPerPax: estimatedPerPax,
    };
  }

  async onModuleInit() {
    await this.ensureNonUniqueProductionCodeIndex();
  }

  async create(
    input: CreateMenuProductionDto,
    createdBy?: string,
    site?: string,
    assistedBy?: string,
  ) {
    const recipeById = await this.findEligibleRecipesById([input.recipeId]);
    const normalizedRecipeId = this.normalizeRecipeId(input.recipeId);
    const recipe = recipeById.get(normalizedRecipeId);
    if (!recipe) {
      throw new BadRequestException(
        `Only approved recipes can be used for menu production. Not eligible recipe id: ${normalizedRecipeId}.`,
      );
    }
    const productionCode = await this.nextMenuProductionCode();

    const normalizedSite = this.requireSite(site);
    const normalizedUnitManagerId = this.normalizeOptionalUserId(
      input.unitManagerId,
      'Unit manager id',
    );
    const menuSnapshot = this.resolveMenuSnapshot(input, recipe);
    const costSnapshot = this.calculateMenuProductionCostSnapshot(
      await this.resolveProductionPrices(input, recipe, normalizedSite),
      recipe,
      2,
    );
    const isDraft = input.saveAsDraft === true;
    const finance = isDraft ? {} : await this.financeSnapshot(normalizedSite);
    const created = await this.menuProductionModel.create({
      costCalculationVersion: 2,
      productionCode,
      recipeId: recipe.id,
      recipeCode: recipe.recipeCode,
      recipeVersion: recipe.version,
      menuName: menuSnapshot.menuName,
      category: menuSnapshot.category,
      group: input.group?.trim() || undefined,
      clientId: input.clientId?.trim(),
      clientName: input.clientName?.trim(),
      portion: input.portion,
      cost: costSnapshot.estimatedTotalCost ?? input.cost,
      estimatedTotalCost: costSnapshot.estimatedTotalCost,
      estimatedCostPerPax: costSnapshot.estimatedCostPerPax,
      ingredientVendors: costSnapshot.ingredientVendors,
      recipeSnapshot: {
        portionSize: recipe.portionSize,
        ingredients: recipe.ingredients ?? [],
      },
      productionDate: input.productionDate,
      approvalStatus: 'pending',
      salesApprovalStatus: 'pending',
      ...finance,
      isDraft,
      ...(isDraft
        ? {}
        : { submittedAt: new Date(), submittedBy: assistedBy || createdBy }),
      storeRequestStatus: 'not-requested',
      createdBy,
      unitManagerId: normalizedUnitManagerId,
      assistedBy,
      site: normalizedSite,
    });
    if (!created.isDraft) {
      this.dispatchMenuProductionSubmissionNotifications([created]);
    }
    return created;
  }

  async createMany(
    inputs: CreateMenuProductionDto[],
    createdBy?: string,
    site?: string,
    assistedBy?: string,
    costCalculationVersion = 2,
    replacement?: {
      stage: string;
      sourceId: string;
      editor: string;
      rows: MenuProduction[];
    },
  ) {
    if (!inputs.length) return [];
    const normalizedInputs = inputs.map((input) => ({
      ...input,
      recipeId: this.normalizeRecipeId(input.recipeId),
      productionDate: input.productionDate.trim(),
    }));
    const draftValues = new Set(
      normalizedInputs.map((input) => input.saveAsDraft === true),
    );
    if (draftValues.size > 1) {
      throw new BadRequestException(
        'Bulk menu production cannot mix draft and submitted menus.',
      );
    }
    const saveAsDraft = normalizedInputs[0]?.saveAsDraft === true;
    const submittedAt = saveAsDraft ? undefined : new Date();
    const recipeById = await this.findEligibleRecipesById(
      normalizedInputs.map((item) => item.recipeId),
    );

    const normalizedSite = this.requireSite(site);
    const finance = saveAsDraft
      ? {}
      : await this.financeSnapshot(normalizedSite);
    const uniqueDates = Array.from(
      new Set(normalizedInputs.map((item) => item.productionDate)),
    );
    const productionCodes = await this.allocateMenuProductionCodes(
      uniqueDates.length,
    );
    const productionCodeByDate = new Map(
      uniqueDates.map((date, index) => [date, productionCodes[index]]),
    );
    const priceRequests = new Map<
      string,
      ReturnType<RawMaterialsService['findVendorPrices']>
    >();
    const payload = await Promise.all(
      normalizedInputs.map(async (input, rowIndex) => {
        const recipe = recipeById.get(input.recipeId);
        if (!recipe) {
          throw new BadRequestException(
            `Only approved recipes can be used for menu production. Not eligible recipe id: ${input.recipeId}.`,
          );
        }
        const menuSnapshot = this.resolveMenuSnapshot(input, recipe);
        const costSnapshot = this.calculateMenuProductionCostSnapshot(
          await this.resolveProductionPrices(
            input,
            recipe,
            normalizedSite,
            priceRequests,
          ),
          recipe,
          costCalculationVersion,
        );

        return {
          ...(costCalculationVersion === 2 ? { costCalculationVersion } : {}),
          productionCode: productionCodeByDate.get(input.productionDate),
          recipeId: recipe.id,
          recipeCode: recipe.recipeCode,
          recipeVersion: recipe.version,
          menuName: menuSnapshot.menuName,
          category: menuSnapshot.category,
          group: input.group?.trim() || undefined,
          clientId: input.clientId?.trim(),
          clientName: input.clientName?.trim(),
          portion: input.portion,
          cost: costSnapshot.estimatedTotalCost ?? input.cost,
          estimatedTotalCost: costSnapshot.estimatedTotalCost,
          estimatedCostPerPax: costSnapshot.estimatedCostPerPax,
          ingredientVendors: costSnapshot.ingredientVendors,
          recipeSnapshot: {
            portionSize: recipe.portionSize,
            ingredients: recipe.ingredients ?? [],
          },
          productionDate: input.productionDate,
          approvalStatus: 'pending',
          salesApprovalStatus: 'pending',
          ...finance,
          isDraft: saveAsDraft,
          ...(saveAsDraft ? { draftRowIndex: rowIndex } : {}),
          ...(submittedAt
            ? { submittedAt, submittedBy: assistedBy || createdBy }
            : {}),
          storeRequestStatus: 'not-requested',
          createdBy,
          unitManagerId: this.normalizeOptionalUserId(
            input.unitManagerId,
            'Unit manager id',
          ),
          assistedBy,
          site: normalizedSite,
        };
      }),
    );

    const rows = replacement?.rows;
    const previous = rows?.[0];
    const editableFields = [
      'recipeId',
      'group',
      'clientId',
      'clientName',
      'portion',
      'productionDate',
      'unitManagerId',
      'ingredientVendors',
    ] as const;
    const changed =
      rows &&
      (rows.length !== payload.length ||
        payload.some((row, index) =>
          editableFields.some(
            (field) => !sameDraftValue(row[field], rows[index]?.[field]),
          ),
        ));
    const audit =
      changed && replacement
        ? { lastEditedBy: replacement.editor, lastEditedAt: new Date() }
        : previous
          ? {
              lastEditedBy: previous.lastEditedBy,
              lastEditedAt: previous.lastEditedAt,
            }
          : {};
    const createdDocs = await this.menuProductionModel.insertMany(
      replacement
        ? payload.map((row) => ({
            ...row,
            ...audit,
            draftStage: replacement.stage,
            draftStageSource: replacement.sourceId,
          }))
        : payload,
      { ordered: Boolean(replacement) },
    );

    if (createdDocs.length > 0 && !saveAsDraft) {
      this.dispatchMenuProductionSubmissionNotifications(createdDocs);
    }

    return createdDocs;
  }

  async findDrafts(
    createdBy?: string,
    site?: string,
    allChefs = false,
    query: ListMenuProductionsQueryDto = {},
  ) {
    const chefId = createdBy?.trim();
    if (!chefId || (!allChefs && !site?.trim())) {
      throw new BadRequestException(
        'Chef identity is required to load menu production drafts.',
      );
    }

    await this.resumeDraftChanges(site);
    const filter = this.withSiteFilter(
      { isDraft: true, draftStage: { $exists: false } },
      site,
    );
    const paginated = Boolean(query.page || query.limit);
    const batchPage = paginated
      ? (
          await this.menuProductionModel.aggregate<ProductionBatchPage>(
            productionBatchPagePipeline(filter, query, true),
          )
        )[0]
      : undefined;
    const ids = batchPage?.items.flatMap((batch) => batch.ids) ?? [];
    const items =
      paginated && !ids.length
        ? []
        : await this.menuProductionModel
            .find(
              paginated ? { $and: [filter, { _id: { $in: ids } }] } : filter,
            )
            .sort({ updatedAt: -1, createdAt: -1 })
            .lean();

    const ownerIds = [
      ...new Set(
        items.flatMap((item) => (item.createdBy ? [item.createdBy] : [])),
      ),
    ];
    const ownerNames = ownerIds.length
      ? await this.users.findNamesByIds(ownerIds)
      : new Map<string, string>();
    return {
      items: items.map((item) => ({
        ...item,
        createdByName: ownerNames.get(item.createdBy ?? '') ?? '',
      })),
      total: batchPage?.total[0]?.count ?? (paginated ? 0 : items.length),
    };
  }

  async syncDraftCosts() {
    const drafts = await this.menuProductionModel
      .find({
        isDraft: true,
        draftStage: { $exists: false },
        draftBatchChange: { $exists: false },
      })
      .lean();
    const recipeIds = Array.from(
      new Set(
        drafts
          .map((draft) => draft.recipeId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const recipes = recipeIds.length
      ? await this.recipeModel
          .find({ _id: { $in: recipeIds } })
          .select({
            name: 1,
            category: 1,
            version: 1,
            portionSize: 1,
            ingredients: 1,
          })
          .lean()
      : [];
    const recipesById = new Map(
      recipes.map((recipe) => [String(recipe._id), recipe]),
    );
    const priceRequests = new Map<
      string,
      ReturnType<RawMaterialsService['findVendorPrices']>
    >();
    let updatedDrafts = 0;
    let skippedDrafts = 0;

    for (const draft of drafts) {
      const recipeId = draft.recipeId?.trim();
      const site = draft.site?.trim();
      const liveRecipe = recipeId ? recipesById.get(recipeId) : undefined;
      const ingredients =
        draft.recipeSnapshot?.ingredients ?? liveRecipe?.ingredients;
      if (!recipeId || !site || !ingredients?.length) {
        skippedDrafts += 1;
        continue;
      }

      const recipe: EligibleRecipe = {
        id: recipeId,
        name: liveRecipe?.name ?? draft.menuName,
        category: liveRecipe?.category ?? draft.category,
        version: liveRecipe?.version ?? draft.recipeVersion ?? 1,
        portionSize:
          draft.recipeSnapshot?.portionSize ?? liveRecipe?.portionSize,
        ingredients,
      };
      const savedVendors = this.normalizeIngredientVendors(
        draft.ingredientVendors,
      );
      const fallbackVendors = ingredients.flatMap((ingredient, index) => {
        const existing = this.findIngredientVendor(
          savedVendors,
          index,
          ingredient.productCode,
          ingredient.name,
          ingredient.unitOfMeasures,
        );
        const price = Number(ingredient.priceUom);
        if (
          existing ||
          ingredient.priceSourceSite ||
          ingredient.priceSource === 'pricelist' ||
          !Number.isFinite(price) ||
          price <= 0
        )
          return [];
        return [{ ingredientIndex: index, price }];
      });
      const input: CreateMenuProductionDto = {
        recipeId,
        portion: draft.portion,
        cost: draft.cost,
        productionDate: draft.productionDate,
        ingredientVendors: [...savedVendors, ...fallbackVendors],
        saveAsDraft: true,
      };
      const priced = await this.resolveProductionPrices(
        input,
        recipe,
        site,
        priceRequests,
      );
      const cost = this.calculateMenuProductionCostSnapshot(
        priced,
        recipe,
        draft.costCalculationVersion,
      );
      const existingVendors = savedVendors;
      const updatedAt = (draft as typeof draft & { updatedAt?: Date })
        .updatedAt;
      if (!cost.ingredientVendors.some((vendor) => (vendor.price ?? 0) > 0)) {
        skippedDrafts += 1;
        continue;
      }
      if (
        JSON.stringify(existingVendors) ===
          JSON.stringify(cost.ingredientVendors) &&
        draft.estimatedTotalCost === cost.estimatedTotalCost &&
        draft.estimatedCostPerPax === cost.estimatedCostPerPax
      )
        continue;

      const result = await this.menuProductionModel.updateOne(
        {
          _id: draft._id,
          isDraft: true,
          ...(updatedAt ? { updatedAt } : {}),
        },
        {
          $set: {
            ingredientVendors: cost.ingredientVendors,
            ...(cost.estimatedTotalCost !== undefined
              ? {
                  cost: cost.estimatedTotalCost,
                  estimatedTotalCost: cost.estimatedTotalCost,
                }
              : {}),
            ...(cost.estimatedCostPerPax !== undefined
              ? { estimatedCostPerPax: cost.estimatedCostPerPax }
              : {}),
          },
        },
      );
      if (result.matchedCount) updatedDrafts += 1;
      else skippedDrafts += 1;
    }

    return { scannedDrafts: drafts.length, updatedDrafts, skippedDrafts };
  }

  private async loadDraftBatch(code: string, site?: string) {
    const filter = this.withSiteFilter(
      { productionCode: code, isDraft: true },
      site,
    );
    const rows = await this.menuProductionModel
      .find(filter)
      .sort({ draftRowIndex: 1, _id: 1 })
      .lean();
    if (!rows.length || rows.some((row) => row.draftStage))
      throw new NotFoundException('Menu production draft not found.');
    const first = rows[0];
    if (first.draftBatchChange) {
      await this.finishDraftChange(first, first.draftBatchChange);
      throw new ConflictException('Draft changed. Refresh the list.');
    }
    return rows;
  }

  // The first row is retired last. Its atomic claim serializes operations across API instances.
  private async commitDraftChange(
    first: MenuProduction & { _id: Types.ObjectId; __v?: number },
    change: DraftBatchChange,
  ) {
    const claim = await this.menuProductionModel.updateOne(
      {
        _id: first._id,
        site: first.site,
        isDraft: true,
        __v: first.__v ?? { $exists: false },
        draftBatchChange: { $exists: false },
      },
      { $set: { draftBatchChange: change } },
    );
    if (!claim.modifiedCount) {
      if (change.kind === 'replace')
        await this.menuProductionModel.deleteMany({ draftStage: change.stage });
      throw new ConflictException('Draft changed. Refresh the list.');
    }
    await this.finishDraftChange(first, change);
  }

  private async resumeDraftChanges(site?: string) {
    // A process can exit between staging and claiming. Fence its version before reclaiming its rows.
    const cutoff = Types.ObjectId.createFromTime(
      Math.floor(Date.now() / 1000) - 86400,
    ).toString();
    const pending = await this.menuProductionModel
      .find(
        this.withSiteFilter(
          {
            isDraft: true,
            $or: [
              { 'draftBatchChange.kind': { $exists: true } },
              { draftStage: { $type: 'string', $lt: cutoff } },
            ],
          },
          site,
        ),
      )
      .lean();
    const abandoned = new Map<string, string>();
    for (const row of pending) {
      if (row.draftBatchChange)
        await this.finishDraftChange(row, row.draftBatchChange);
      if (row.draftStage && row.draftStageSource)
        abandoned.set(row.draftStage, row.draftStageSource);
    }
    for (const [stage, source] of abandoned) {
      await this.menuProductionModel.updateOne(
        { _id: source, isDraft: true, draftBatchChange: { $exists: false } },
        { $inc: { __v: 1 } },
      );
      const committed = await this.menuProductionModel.exists({
        _id: source,
        'draftBatchChange.stage': stage,
      });
      if (!committed)
        await this.menuProductionModel.deleteMany({ draftStage: stage });
    }
  }

  // Every step is idempotent so a retry can finish a claimed batch after a process interruption.
  private async finishDraftChange(
    first: MenuProduction & { _id: Types.ObjectId },
    change: DraftBatchChange,
  ) {
    const others = {
      site: first.site,
      productionCode: first.productionCode,
      isDraft: true,
      _id: { $ne: first._id },
    };
    const anchor = {
      _id: first._id,
      isDraft: true,
      draftBatchChange: { $exists: true },
    };
    if (change.kind === 'submit') {
      await this.menuProductionModel.updateMany(others, {
        $set: change.fields,
      });
      const completed = await this.menuProductionModel.updateOne(anchor, {
        $set: change.fields,
        $unset: { draftBatchChange: 1 },
      });
      if (completed.modifiedCount) {
        const records = await this.menuProductionModel
          .find({
            site: first.site,
            productionCode: first.productionCode,
            isDraft: false,
          })
          .lean();
        this.dispatchMenuProductionSubmissionNotifications(records);
      }
    } else {
      await this.menuProductionModel.deleteMany(others);
      if (change.kind === 'replace') {
        await this.menuProductionModel.updateMany(
          { draftStage: change.stage },
          { $unset: { draftStage: 1, draftStageSource: 1 } },
        );
      }
      await this.menuProductionModel.deleteOne(anchor);
    }
  }

  async deleteDraft(
    productionCode: string,
    createdBy?: string,
    site?: string,
    allChefs = false,
  ) {
    const normalizedCode = productionCode?.trim();
    const chefId = createdBy?.trim();
    if (!normalizedCode || !chefId || (!allChefs && !site?.trim())) {
      throw new BadRequestException('Menu production draft is invalid.');
    }

    const rows = await this.loadDraftBatch(normalizedCode, site);
    await this.commitDraftChange(rows[0], { kind: 'delete' });
    return { productionCode: normalizedCode, deletedCount: rows.length };
  }

  async replaceDraft(
    productionCode: string,
    inputs: CreateMenuProductionDto[],
    createdBy?: string,
    site?: string,
    assistedBy?: string,
    allChefs = false,
  ) {
    const normalizedCode = productionCode?.trim();
    const chefId = createdBy?.trim();
    if (!normalizedCode || !chefId || (!allChefs && !site?.trim())) {
      throw new BadRequestException('Menu production draft is invalid.');
    }

    const rows = await this.loadDraftBatch(normalizedCode, site);
    const original = rows[0];
    if (!original.createdBy || !inputs.length)
      throw new BadRequestException('Menu production draft is invalid.');
    const stage = new Types.ObjectId().toString();
    // Prepare all rows before claiming the original. Incomplete or losing writes stay invisible.
    const created = await this.createMany(
      inputs.map((input) => ({
        ...input,
        unitManagerId: input.unitManagerId ?? original.unitManagerId,
        saveAsDraft: true,
      })),
      original.createdBy,
      original.site,
      assistedBy,
      original.costCalculationVersion ?? 1,
      { stage, sourceId: String(original._id), editor: chefId, rows },
    ).catch(async (error: unknown) => {
      await this.menuProductionModel.deleteMany({ draftStage: stage });
      throw error;
    });
    await this.commitDraftChange(original, { kind: 'replace', stage });
    return created.map((row) => {
      const item = row.toObject<MenuProduction & { _id: Types.ObjectId }>();
      delete item.draftStage;
      delete item.draftStageSource;
      return item;
    });
  }

  async submitDraftBatch(
    productionCode: string,
    createdBy?: string,
    site?: string,
    allChefs = false,
  ) {
    const normalizedCode = productionCode?.trim();
    const chefId = createdBy?.trim();
    if (!normalizedCode || !chefId || (!allChefs && !site?.trim())) {
      throw new BadRequestException('Menu production draft is invalid.');
    }

    const drafts = await this.loadDraftBatch(normalizedCode, site);
    if (drafts.some((draft) => !draft.group?.trim())) {
      throw new BadRequestException('Group By is required for every menu.');
    }
    const recipeIds = drafts.flatMap((draft) =>
      draft.recipeId ? [draft.recipeId] : [],
    );
    if (recipeIds.length) {
      const referenceRecipes = await this.recipeModel
        .find({ _id: { $in: recipeIds } })
        .select({ name: 1, category: 1, portionSize: 1, ingredients: 1 })
        .lean();
      for (const draft of drafts) {
        const recipe = referenceRecipes.find(
          (item) => String(item._id) === String(draft.recipeId),
        );
        if (!recipe) continue;
        this.calculateMenuProductionCostSnapshot(
          {
            recipeId: String(draft.recipeId),
            portion: draft.portion,
            cost: 0,
            productionDate: draft.productionDate,
            ingredientVendors: draft.ingredientVendors,
          },
          {
            ...recipe,
            ...draft.recipeSnapshot,
            id: String(recipe._id),
            version: recipe.version ?? 1,
          },
          draft.costCalculationVersion,
        );
      }
    }
    const finance = await this.financeSnapshot(
      this.requireSite(drafts[0].site ?? site),
    );
    await this.commitDraftChange(drafts[0], {
      kind: 'submit',
      fields: {
        isDraft: false,
        submittedBy: chefId,
        submittedAt: new Date(),
        salesApprovalStatus: 'pending',
        ...finance,
      },
    });
    const submitted = await this.menuProductionModel
      .find({
        _id: { $in: drafts.map((draft) => draft._id) },
        isDraft: false,
      })
      .lean();
    return submitted;
  }

  async findAll(
    query: ListMenuProductionsQueryDto,
    site?: string,
    unitManagerId?: string,
  ) {
    await this.backfillMissingMenuProductionCodes();

    const filter: Record<string, unknown> = { isDraft: { $ne: true } };
    const andFilters: Record<string, unknown>[] = [];
    const siteFilter = this.buildSiteFilter(site);
    if (Object.keys(siteFilter).length) {
      andFilters.push(siteFilter);
    }
    const unitManagerFilter = this.buildUnitManagerFilter(unitManagerId);
    if (Object.keys(unitManagerFilter).length) {
      andFilters.push(unitManagerFilter);
    }
    if (query.search?.trim()) {
      const text = query.search.trim();
      andFilters.push({
        $or: [
          { productionCode: new RegExp(this.escapeRegExp(text), 'i') },
          { menuName: new RegExp(this.escapeRegExp(text), 'i') },
          { category: new RegExp(this.escapeRegExp(text), 'i') },
        ],
      });
    }
    if (andFilters.length) {
      filter.$and = andFilters;
    }
    if (query.approvalStatus) filter.approvalStatus = query.approvalStatus;
    if (query.storeRequestStatus)
      filter.storeRequestStatus = query.storeRequestStatus;
    if (query.productionDate) filter.productionDate = query.productionDate;

    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.menuProductionModel
        .find(filter)
        .sort({ productionDate: 1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.menuProductionModel.countDocuments(filter),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async setApprovalStatus(
    id: string,
    status: ApprovalStatus,
    site?: string,
    reviewedBy?: string,
    unitManagerId?: string,
    rejectionReason?: string,
  ) {
    const salesDetails = await this.menuProductionModel
      .findOne(
        this.withUnitManagerFilter(
          this.withSiteFilter({ _id: id }, site),
          unitManagerId,
        ),
      )
      .select({
        sellingPricePerPax: 1,
        sellingQuantity: 1,
        salesRejectionReason: 1,
        salesApprovalStatus: 1,
      })
      .lean();
    if (!salesDetails) throw new NotFoundException('Menu production not found');
    if (
      status === 'approved' &&
      (salesDetails.salesRejectionReason?.trim() ||
        typeof salesDetails.sellingPricePerPax !== 'number' ||
        typeof salesDetails.sellingQuantity !== 'number' ||
        !Number.isFinite(salesDetails.sellingPricePerPax) ||
        !Number.isFinite(salesDetails.sellingQuantity))
    ) {
      throw new BadRequestException(
        'Selling price per pax and selling quantity must be completed by Admin Site before approval.',
      );
    }
    const actor = reviewedBy?.trim();
    const reason = rejectionReason?.trim();
    if (status === 'rejected' && !reason) {
      throw new BadRequestException('Rejection reason is required.');
    }
    const filter = this.withUnitManagerFilter(
      this.withSiteFilter(
        {
          _id: id,
          isDraft: { $ne: true },
          srQuantityEdit: { $exists: false },
          approvalStatus: 'pending',
          storeRequestStatus: 'not-requested',
        },
        site,
      ),
      unitManagerId,
    );
    const updated = await this.menuProductionModel
      .findOneAndUpdate(
        filter,
        {
          $set: {
            approvalStatus: status,
            salesApprovalStatus: salesDetails.salesApprovalStatus ?? 'pending',
            storeRequestStatus: 'not-requested',
            ...(actor ? { reviewedBy: actor } : {}),
            ...(status === 'approved' ? { approvedAt: new Date() } : {}),
            ...(status === 'rejected' ? { rejectionReason: reason } : {}),
          },
          $unset: {
            ...(status === 'approved' ? { rejectionReason: 1 } : {}),
            ...(status !== 'approved' ? { approvedAt: 1 } : {}),
            fulfilledBy: 1,
            storeFulfillmentItems: 1,
            storeFulfillmentCompletedAt: 1,
            storeFulfillmentNote: 1,
            storeCancelledBy: 1,
            storeCancelledAt: 1,
            storeCancellationReason: 1,
          },
        },
        { returnDocument: 'after' },
      )
      .lean();
    if (!updated) throw new NotFoundException('Menu production not found');

    await this.completeManagerReview(updated);
    return updated;
  }

  private async completeManagerReview(
    updated: MenuProduction & { _id?: unknown },
  ) {
    const batchReview = await this.finalizeMenuProductionBatchReview(updated);
    if (batchReview.isComplete) {
      updated.storeRequestStatus = batchReview.readyForStore
        ? 'requested'
        : 'not-requested';
    }

    if (batchReview.readyForStore) {
      this.notificationsService
        .createHierarchicalNotification(
          updated.createdBy || 'system',
          'New Store Request Dispatched',
          `All ${batchReview.approvedCount} menus in production batch ${updated.productionCode} have been approved. Materials aggregation is ready for distribution fulfillment.`,
          updated.site || 'global',
          'storekeeper',
          'STORE_REQUEST_STOREKEEPER',
          { productionCode: updated.productionCode },
        )
        .catch((err) =>
          this.logger.error(
            `Storekeeper notification failed: ${this.errorMessage(err)}`,
          ),
        );

      this.notificationsService
        .createHierarchicalNotification(
          'system',
          'Menu Production Approved',
          `All menus in production batch ${updated.productionCode} have been approved by the Unit Manager and forwarded to Storekeeper.`,
          updated.site || 'global',
          'chef',
          'STORE_REQUEST_RECORDS',
          { productionCode: updated.productionCode },
        )
        .catch((err) =>
          this.logger.error(
            `Chef notification failed: ${this.errorMessage(err)}`,
          ),
        );
    } else if (batchReview.isComplete && batchReview.rejectedCount > 0) {
      this.notificationsService
        .createHierarchicalNotification(
          'system',
          'Menu Production Returned',
          `Production batch ${updated.productionCode} was returned to Chef because ${batchReview.rejectedCount} menu(s) were rejected. It was not forwarded to Storekeeper.`,
          updated.site || 'global',
          'chef',
          'STORE_REQUEST_RECORDS',
          { productionCode: updated.productionCode },
        )
        .catch((err) =>
          this.logger.error(
            `Chef returned-batch notification failed: ${this.errorMessage(err)}`,
          ),
        );
    }

    if (
      batchReview.isComplete &&
      (batchReview.allApproved || batchReview.rejectedCount > 0)
    ) {
      this.notificationsService
        .markRoleNotificationsAsRead({
          siteCode: updated.site || 'global',
          targetUserRole: 'unit.manager',
          componentKey: 'MENU_PRODUCTION_APPROVAL_REQUESTS',
        })
        .catch((err) =>
          this.logger.error(
            `Failed to clear manager badges: ${this.errorMessage(err)}`,
          ),
        );

      if (batchReview.readyForStore || batchReview.rejectedCount > 0) {
        void this.workflowMail
          .notifyMenuProductionBatchReviewed(batchReview.records)
          .catch((error) =>
            this.logger.error(
              `Menu production decision email failed: ${this.errorMessage(error)}`,
            ),
          );
      } else {
        await this.notifyFinanceApprovalReady(
          batchReview.records,
          batchReview.financeControllerIds,
        );
      }
    }
  }

  async changeRejectedMenu(
    id: string,
    input: ChangeRejectedMenuProductionDto,
    chefId?: string,
    site?: string,
  ) {
    const normalizedChefId = chefId?.trim();
    if (!normalizedChefId) {
      throw new BadRequestException('Chef identity is required.');
    }
    const normalizedSite = this.requireSite(site);
    const scope = input.scope ?? 'all';
    const changesMenu = scope === 'all' || scope === 'menu';
    const changesGroup = scope === 'all' || scope === 'group';
    const changesPortion = scope === 'all' || scope === 'portion';
    const filter = this.withSiteFilter(
      {
        _id: id,
        approvalStatus: 'rejected',
        isDraft: { $ne: true },
      },
      normalizedSite,
    );
    const existing = await this.menuProductionModel.findOne(filter).lean();
    if (!existing) {
      throw new NotFoundException('Rejected menu production not found.');
    }

    const normalizedRecipeId = changesMenu
      ? this.normalizeRecipeId(input.recipeId ?? '')
      : this.normalizeOptionalRecipeId(existing.recipeId);
    if (changesMenu && !normalizedRecipeId) {
      throw new BadRequestException('Existing menu recipe is not available.');
    }
    const normalizedGroup = changesGroup
      ? input.group?.trim()
      : existing.group?.trim();
    if (changesGroup && !normalizedGroup) {
      throw new BadRequestException('Group By is required.');
    }
    const portion = changesPortion
      ? Number(input.portion)
      : Number(existing.portion);
    if (
      (changesMenu || changesPortion) &&
      (!Number.isInteger(portion) || portion < 1)
    ) {
      throw new BadRequestException('Portion must be a positive integer.');
    }
    if (
      changesMenu &&
      this.normalizeOptionalRecipeId(existing.recipeId) === normalizedRecipeId
    ) {
      throw new BadRequestException(
        'Select a different approved menu for the replacement.',
      );
    }

    let recipe: EligibleRecipe | undefined;
    let costSnapshot: ReturnType<
      typeof this.calculateMenuProductionCostSnapshot
    > | null = null;
    if (changesMenu) {
      if (!normalizedRecipeId) {
        throw new BadRequestException('Existing menu recipe is not available.');
      }
      const recipeById = await this.findEligibleRecipesById([
        normalizedRecipeId,
      ]);
      recipe = recipeById.get(normalizedRecipeId);
      if (!recipe) {
        throw new BadRequestException('Replacement menu is not eligible.');
      }
      const ingredientVendors = input.ingredientVendors ?? [];
      const replacementInput: CreateMenuProductionDto = {
        recipeId: normalizedRecipeId,
        portion,
        cost: 0,
        ingredientVendors,
        productionDate: existing.productionDate,
      };
      costSnapshot = this.calculateMenuProductionCostSnapshot(
        await this.resolveProductionPrices(
          replacementInput,
          recipe,
          this.requireSite(existing.site),
        ),
        recipe,
        existing.costCalculationVersion,
      );
    } else if (changesPortion && existing.costCalculationVersion === 2) {
      const snapshot = existing.recipeSnapshot;
      if (!snapshot?.ingredients?.length) {
        throw new BadRequestException(
          'The saved recipe ingredients are required to revise portions.',
        );
      }
      for (const [index, ingredient] of snapshot.ingredients.entries()) {
        const vendor = this.findIngredientVendor(
          existing.ingredientVendors ?? [],
          index,
          ingredient.productCode ?? '',
          ingredient.name ?? '',
          ingredient.unitOfMeasures ?? '',
        );
        if (
          !Number.isFinite(ingredient.qty) ||
          !Number.isFinite(vendor?.price)
        ) {
          throw new BadRequestException(
            `Saved quantity and price are required for ${ingredient.name || ingredient.productCode}.`,
          );
        }
      }
      costSnapshot = this.calculateMenuProductionCostSnapshot(
        {
          recipeId: normalizedRecipeId ?? '',
          portion,
          cost: 0,
          productionDate: existing.productionDate,
          ingredientVendors: existing.ingredientVendors,
        },
        {
          ...snapshot,
          id: normalizedRecipeId ?? '',
          name: existing.menuName,
          category: existing.category,
          version: existing.recipeVersion ?? 1,
        },
        existing.costCalculationVersion,
      );
    }
    const salesBasisChanged =
      normalizedGroup !== existing.group?.trim() ||
      portion !== existing.portion;
    const preserveApprovedSales =
      existing.salesApprovalStatus === 'approved' && !salesBasisChanged;
    const updatedValues: Record<string, unknown> = {
      approvalStatus: 'pending',
      storeRequestStatus: 'not-requested',
      ...(!preserveApprovedSales ? { salesApprovalStatus: 'pending' } : {}),
    };
    if (existing.financeCostStatus === 'rejected') {
      updatedValues.financeCostStatus = 'pending';
    }
    if (changesGroup) updatedValues.group = normalizedGroup;
    if (changesPortion) updatedValues.portion = portion;
    if (costSnapshot) {
      updatedValues.cost = costSnapshot.estimatedTotalCost ?? 0;
      updatedValues.estimatedTotalCost = costSnapshot.estimatedTotalCost;
      updatedValues.estimatedCostPerPax = costSnapshot.estimatedCostPerPax;
      updatedValues.ingredientVendors = costSnapshot.ingredientVendors;
      if (recipe)
        updatedValues.recipeSnapshot = {
          portionSize: recipe.portionSize,
          ingredients: recipe.ingredients ?? [],
        };
    }
    if (changesPortion && !changesMenu && !costSnapshot) {
      const existingPortion = Number(existing.portion);
      const existingTotalCost = Number(
        existing.estimatedTotalCost ?? existing.cost,
      );
      const existingCostPerPax = Number.isFinite(
        Number(existing.estimatedCostPerPax),
      )
        ? Number(existing.estimatedCostPerPax)
        : Number.isFinite(existingTotalCost) && existingPortion > 0
          ? existingTotalCost / existingPortion
          : undefined;
      if (existingCostPerPax !== undefined) {
        updatedValues.cost = existingCostPerPax * portion;
        updatedValues.estimatedTotalCost = existingCostPerPax * portion;
        updatedValues.estimatedCostPerPax = existingCostPerPax;
      }
    }
    if (changesMenu && recipe) {
      updatedValues.recipeId = recipe.id;
      updatedValues.recipeCode = recipe.recipeCode;
      updatedValues.recipeVersion = recipe.version;
      updatedValues.menuName = recipe.name;
      updatedValues.category = recipe.category;
    }
    const updated = await this.menuProductionModel
      .findOneAndUpdate(
        {
          ...filter,
          salesApprovalStatus: existing.salesApprovalStatus ?? {
            $exists: false,
          },
        },
        {
          $set: {
            ...updatedValues,
          },
          $unset: {
            rejectionReason: 1,
            reviewedBy: 1,
            approvedAt: 1,
            ...(!preserveApprovedSales
              ? {
                  sellingPricePerPax: 1,
                  sellingQuantity: 1,
                  estimatedRevenue: 1,
                  groupSales: 1,
                  salesInputBy: 1,
                  salesApprovedBy: 1,
                  salesApprovedAt: 1,
                }
              : {}),
            fulfilledBy: 1,
            storeFulfillmentItems: 1,
            storeFulfillmentCompletedAt: 1,
            storeFulfillmentNote: 1,
            storeCancelledBy: 1,
            storeCancelledAt: 1,
            storeCancellationReason: 1,
          },
        },
        { returnDocument: 'after' },
      )
      .lean();
    if (!updated) {
      throw new ConflictException(
        'The rejected menu or its sales approval changed. Refresh before resubmitting.',
      );
    }

    const revisedBatchFilter = this.withSiteFilter(
      {
        ...(existing.productionCode
          ? { productionCode: existing.productionCode }
          : { _id: existing._id }),
        isDraft: { $ne: true },
      },
      normalizedSite,
    );
    if (
      existing.financeApprovalRequired ||
      (existing.salesApprovalStatus === 'approved' && salesBasisChanged)
    ) {
      await this.menuProductionModel.updateMany(revisedBatchFilter, {
        $set: {
          ...(existing.financeApprovalRequired
            ? { financeCostStatus: 'pending', financeSalesStatus: 'pending' }
            : {}),
          ...(salesBasisChanged
            ? {
                salesApprovalStatus: 'pending',
                storeRequestStatus: 'not-requested',
              }
            : {}),
        },
        ...(salesBasisChanged
          ? {
              $unset: {
                sellingPricePerPax: 1,
                sellingQuantity: 1,
                estimatedRevenue: 1,
                groupSales: 1,
                salesInputBy: 1,
                salesApprovedBy: 1,
                salesApprovedAt: 1,
              },
            }
          : {}),
      });
    }
    const revisedBatch = await this.menuProductionModel
      .find(revisedBatchFilter)
      .lean();
    const revisionComplete =
      revisedBatch.length > 0 &&
      revisedBatch.every((item) => item.approvalStatus !== 'rejected');
    if (revisionComplete) {
      const revisionFingerprint = createHash('sha256')
        .update(
          revisedBatch
            .map(
              (item) =>
                `${this.textValue(item._id)}:${this.textValue(item.recipeId)}:${item.approvalStatus}`,
            )
            .sort()
            .join('|'),
        )
        .digest('hex')
        .slice(0, 16);
      if (
        preserveApprovedSales &&
        revisedBatch.every((item) => this.isSalesApproved(item))
      ) {
        await this.notificationsService
          .createHierarchicalNotification(
            normalizedChefId,
            'Revised Menu Production Ready For Approval',
            `Revised recipes in ${existing.productionCode} are ready for Unit Manager review. Sales approval is preserved.`,
            existing.site || 'global',
            'unit.manager',
            'MENU_PRODUCTION_APPROVAL_REQUESTS',
            { productionCode: existing.productionCode },
          )
          .catch((error) =>
            this.logger.error(
              `Revised recipe notification failed: ${this.errorMessage(error)}`,
            ),
          );
        void this.workflowMail
          .notifyMenuProductionsReadyForApproval(
            revisedBatch.map((item) => this.toMailRecord(item)),
            `replacement-batch-${existing.productionCode}-${revisionFingerprint}`,
          )
          .catch((error) =>
            this.logger.error(
              `Revised recipe approval email failed: ${this.errorMessage(error)}`,
            ),
          );
      } else {
        this.dispatchMenuProductionSubmissionNotifications(
          revisedBatch,
          `replacement-batch-${existing.productionCode}-${revisionFingerprint}`,
        );
      }
    }

    return updated;
  }

  reviewFinanceCost(
    _id: string,
    _status: 'approved' | 'rejected',
    _controllerId: string,
    _reviewer: string,
    _reason?: string,
  ) {
    return Promise.reject(
      new ConflictException(
        'Finance reviews now apply to a complete batch. Refresh the approval page.',
      ),
    );
  }

  private async notifyFinanceApprovalReady(
    records: ReturnType<MenuProductionsService['toMailRecord']>[],
    controllerIds: string[],
  ) {
    const first = records[0];
    if (!first) return;
    await this.notificationsService
      .createHierarchicalNotification(
        first.createdBy || 'system',
        'Menu Production Ready For Finance Review',
        `Production batch ${first.productionCode} has completed Unit Manager review and is ready for Finance Controller approval.`,
        first.site || 'global',
        'finance-controller',
        'MENU_PRODUCTION_APPROVAL_REQUESTS',
        { productionCode: first.productionCode },
      )
      .catch((error) =>
        this.logger.error(
          `Finance approval notification failed: ${this.errorMessage(error)}`,
        ),
      );
    void this.workflowMail
      .notifyMenuProductionsReadyForApproval(
        records,
        `manager-review-${Date.now()}`,
        controllerIds,
      )
      .catch((error) =>
        this.logger.error(
          `Finance approval email failed: ${this.errorMessage(error)}`,
        ),
      );
  }

  async reviewFinanceBatch(
    ids: string[],
    status: 'approved' | 'rejected',
    controllerId: string,
    reviewer: string,
    reason?: string,
  ) {
    const reviewReason = reason?.trim();
    if (
      status === 'rejected' &&
      (!reviewReason || reviewReason.length < 3 || reviewReason.length > 1000)
    ) {
      throw new BadRequestException(
        'A review reason between 3 and 1000 characters is required.',
      );
    }
    const { menus, filter } = await this.findSalesActionBatch(ids);
    const assignedSites =
      await this.sites?.findFinanceControllerSites(controllerId);
    if (
      menus.some(
        (menu) =>
          (assignedSites && !assignedSites.includes(menu.site ?? '')) ||
          !menu.financeApprovalRequired ||
          !menu.financeControllerIds?.includes(controllerId) ||
          menu.approvalStatus !== 'approved' ||
          !this.isSalesApproved(menu) ||
          menu.storeRequestStatus !== 'not-requested' ||
          menu.salesRejectionReason ||
          typeof menu.sellingPricePerPax !== 'number' ||
          typeof menu.sellingQuantity !== 'number' ||
          !Number.isFinite(menu.sellingPricePerPax) ||
          !Number.isFinite(menu.sellingQuantity) ||
          menu.storeFulfillmentCompletedAt ||
          menu.storeFulfillmentItems?.length,
      ) ||
      menus.every(
        (menu) =>
          menu.financeCostStatus === 'approved' &&
          menu.financeSalesStatus === 'approved',
      )
    ) {
      throw new ConflictException(
        'The complete batch must finish Unit Manager review before Finance review.',
      );
    }
    const result = await this.menuProductionModel.updateMany(
      {
        ...filter,
        financeControllerIds: controllerId,
        financeApprovalRequired: true,
        approvalStatus: 'approved',
        salesApprovalStatus: { $nin: ['pending', 'rejected'] },
        storeRequestStatus: 'not-requested',
      },
      {
        $set: {
          financeCostStatus: status,
          financeSalesStatus: status,
          financeCostReviewedBy: reviewer,
          financeSalesReviewedBy: reviewer,
          financeCostReviewedAt: new Date(),
          financeSalesReviewedAt: new Date(),
          ...(status === 'rejected'
            ? {
                approvalStatus: 'pending',
                salesApprovalStatus: 'pending',
                financeReviewReason: reviewReason,
              }
            : {}),
        },
        $unset:
          status === 'rejected'
            ? { approvedAt: 1 }
            : { financeReviewReason: 1 },
      },
    );
    if (result.matchedCount !== menus.length) {
      throw new ConflictException(
        'The MPR changed during Finance review. Refresh the list.',
      );
    }
    const first = menus[0];
    if (status === 'rejected') {
      await this.notificationsService
        .createHierarchicalNotification(
          controllerId,
          'Finance Review Returned To Unit Manager',
          `Finance returned ${first.productionCode} for Unit Manager review: ${reviewReason}`,
          first.site || 'global',
          'unit.manager',
          'MENU_PRODUCTION_APPROVAL_REQUESTS',
          { productionCode: first.productionCode, reason: reviewReason },
        )
        .catch((error) =>
          this.logger.error(
            `Finance return notification failed: ${this.errorMessage(error)}`,
          ),
        );
      void this.workflowMail
        .notifyMenuProductionsReadyForApproval(
          menus.map((menu) =>
            this.toMailRecord({ ...menu, financeReviewReason: reviewReason }),
          ),
          `finance-return-${Date.now()}`,
        )
        .catch((error) =>
          this.logger.error(
            `Finance return email failed: ${this.errorMessage(error)}`,
          ),
        );
    } else {
      const reviewed = await this.finalizeMenuProductionBatchReview(first);
      if (reviewed.readyForStore) {
        await this.notificationsService
          .createHierarchicalNotification(
            controllerId,
            'New Store Request Dispatched',
            `Production batch ${first.productionCode} has completed Unit Manager and Finance approval and is ready for fulfillment.`,
            first.site || 'global',
            'storekeeper',
            'STORE_REQUEST_STOREKEEPER',
            { productionCode: first.productionCode },
          )
          .catch((error) =>
            this.logger.error(
              `Storekeeper notification failed: ${this.errorMessage(error)}`,
            ),
          );
        await this.notificationsService
          .createHierarchicalNotification(
            controllerId,
            'Menu Production Approved',
            `Production batch ${first.productionCode} has completed Finance approval and was forwarded to Storekeeper.`,
            first.site || 'global',
            'chef',
            'STORE_REQUEST_RECORDS',
            { productionCode: first.productionCode },
          )
          .catch((error) =>
            this.logger.error(
              `Chef approval notification failed: ${this.errorMessage(error)}`,
            ),
          );
        void this.workflowMail
          .notifyMenuProductionBatchReviewed(reviewed.records)
          .catch((error) =>
            this.logger.error(
              `Finance decision email failed: ${this.errorMessage(error)}`,
            ),
          );
      }
    }
    return { updatedCount: result.matchedCount };
  }

  async financeSites(controllerId: string) {
    const codes =
      (await this.sites?.findFinanceControllerSites(controllerId)) ?? [];
    const summaries = await this.sites?.findSummariesByCodes(codes);
    return codes
      .filter(Boolean)
      .sort()
      .map((code) => ({
        code,
        name: summaries?.get(code)?.name ?? code,
      }));
  }

  reviewFinanceSales(
    _ids: string[],
    _status: 'approved' | 'rejected',
    _controllerId: string,
    _reviewer: string,
    _reason?: string,
  ) {
    return Promise.reject(
      new ConflictException(
        'Finance reviews now apply to a complete batch. Refresh the approval page.',
      ),
    );
  }

  private async findSalesActionBatch(
    ids: string[],
    site?: string,
    unitManagerId?: string,
  ) {
    const normalizedIds = Array.from(
      new Set((ids ?? []).map((id) => id.trim())),
    );
    if (
      !normalizedIds.length ||
      normalizedIds.some((id) => !Types.ObjectId.isValid(id))
    ) {
      throw new BadRequestException('Valid menu production ids are required.');
    }
    const menus = await this.menuProductionModel
      .find(
        this.withUnitManagerFilter(
          this.withSiteFilter(
            { _id: { $in: normalizedIds }, isDraft: { $ne: true } },
            site,
          ),
          unitManagerId,
        ),
      )
      .lean();
    if (menus.length !== normalizedIds.length)
      throw new NotFoundException(
        'MPR not found or not assigned to this reviewer.',
      );
    const keys = new Set(
      menus.map((menu) =>
        this.buildProductionBatchKey({
          productionDate: menu.productionDate,
          productionCode: menu.productionCode,
          site: menu.site,
          id: String(menu._id),
        }),
      ),
    );
    if (keys.size !== 1)
      throw new BadRequestException('Select one complete MPR batch.');
    const first = menus[0];
    const batchFilter = {
      ...(first.productionCode
        ? { productionCode: first.productionCode }
        : { _id: first._id }),
      productionDate: first.productionDate,
      site: first.site || { $in: [null, ''] },
      isDraft: { $ne: true },
    };
    if (
      (await this.menuProductionModel.countDocuments(batchFilter)) !==
      normalizedIds.length
    ) {
      throw new ConflictException(
        'The MPR has changed. Refresh the list before updating sales.',
      );
    }
    return { menus, filter: { ...batchFilter, _id: { $in: normalizedIds } } };
  }

  async editSalesBatch(
    input: EditMenuProductionSalesDto,
    site?: string,
    actor?: string,
  ) {
    let price = input.sellingPricePerPax;
    let quantity = input.sellingQuantity;
    if (!actor?.trim())
      throw new BadRequestException('An editor identity is required.');
    const { menus, filter } = await this.findSalesActionBatch(
      input.menuProductionIds,
      site,
    );
    const groupSales = input.groupPrices
      ? this.calculateGroupSales(menus, input.groupPrices)
      : undefined;
    if (!groupSales && menus.some((menu) => menu.groupSales?.length)) {
      throw new ConflictException(
        'A selling price is required for every menu group.',
      );
    }
    if (groupSales) {
      quantity = groupSales.reduce((total, entry) => total + entry.quantity, 0);
      const revenue = groupSales.reduce(
        (total, entry) => total + entry.estimatedRevenue,
        0,
      );
      price = quantity ? revenue / quantity : 0;
    }
    if (
      price === undefined ||
      quantity === undefined ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isFinite(quantity) ||
      quantity < 0 ||
      !Number.isFinite(price * quantity)
    ) {
      throw new BadRequestException(
        'Valid sales values and an editor identity are required.',
      );
    }
    const result = await this.menuProductionModel.updateMany(filter, {
      $set: {
        sellingPricePerPax: price,
        sellingQuantity: quantity,
        estimatedRevenue: groupSales
          ? this.roundQuantity(
              groupSales.reduce(
                (total, entry) => total + entry.estimatedRevenue,
                0,
              ),
            )
          : this.roundQuantity(price * quantity),
        ...(groupSales ? { groupSales } : {}),
        salesInputBy: actor.trim(),
      },
      $unset: {
        salesRejectionReason: 1,
        salesRejectedBy: 1,
        salesRejectedAt: 1,
      },
    });
    if (result.matchedCount !== menus.length)
      throw new ConflictException(
        'The MPR changed while saving sales. Refresh the list.',
      );
    return { updatedCount: result.matchedCount };
  }

  async approveSalesBatch(
    ids: string[],
    site: string | undefined,
    actor: { id: string; name: string },
    unitManagerId?: string,
  ) {
    if (!actor.id?.trim() || !actor.name?.trim()) {
      throw new BadRequestException('Reviewer identity is required.');
    }
    const { menus, filter } = await this.findSalesActionBatch(
      ids,
      site,
      unitManagerId,
    );
    if (
      menus.some(
        (menu) =>
          menu.storeRequestStatus !== 'not-requested' ||
          menu.salesRejectionReason ||
          menu.storeFulfillmentCompletedAt ||
          menu.storeFulfillmentItems?.length ||
          typeof menu.sellingPricePerPax !== 'number' ||
          typeof menu.sellingQuantity !== 'number' ||
          !Number.isFinite(menu.sellingPricePerPax) ||
          !Number.isFinite(menu.sellingQuantity) ||
          menu.sellingPricePerPax < 0 ||
          menu.sellingQuantity < 0,
      ) ||
      menus.every((menu) => this.isSalesApproved(menu))
    ) {
      throw new ConflictException(
        'Sales are unavailable for approval or already approved.',
      );
    }
    const result = await this.menuProductionModel.updateMany(
      {
        ...filter,
        storeRequestStatus: 'not-requested',
        salesApprovalStatus: { $ne: 'approved' },
        salesRejectionReason: { $in: [null, ''] },
        $or: menus.map((menu) => ({
          _id: menu._id,
          sellingPricePerPax: menu.sellingPricePerPax,
          sellingQuantity: menu.sellingQuantity,
          ...(menu.groupSales
            ? { groupSales: menu.groupSales }
            : { groupSales: { $exists: false } }),
        })),
      },
      {
        $set: {
          salesApprovalStatus: 'approved',
          salesApprovedBy: actor.name,
          salesApprovedAt: new Date(),
        },
      },
    );
    if (result.matchedCount !== menus.length) {
      throw new ConflictException(
        'The MPR changed during sales approval. Refresh the list.',
      );
    }
    if (menus.every((menu) => menu.approvalStatus === 'approved')) {
      await this.completeManagerReview(menus[0]);
    }
    return { updatedCount: result.matchedCount };
  }

  async rejectSalesBatch(
    input: RejectMenuProductionSalesDto,
    site: string | undefined,
    actor: { id: string; name: string },
    unitManagerId?: string,
  ) {
    const reason = input.reason?.trim();
    if (!reason || reason.length < 3 || reason.length > 1000)
      throw new BadRequestException(
        'A sales rejection reason between 3 and 1000 characters is required.',
      );
    if (!actor.id?.trim() || !actor.name?.trim())
      throw new BadRequestException('Reviewer identity is required.');
    const { menus, filter } = await this.findSalesActionBatch(
      input.menuProductionIds,
      site,
      unitManagerId,
    );
    if (
      menus.some(
        (menu) =>
          !['not-requested', 'requested'].includes(menu.storeRequestStatus) ||
          menu.storeFulfillmentCompletedAt ||
          menu.storeFulfillmentItems?.length,
      )
    ) {
      throw new BadRequestException(
        'Completed or cancelled MPRs cannot have sales rejected. Superadmin can use Edit Sales instead.',
      );
    }
    if (
      menus.some(
        (menu) =>
          menu.salesRejectionReason ||
          menu.sellingPricePerPax == null ||
          menu.sellingQuantity == null,
      )
    ) {
      throw new BadRequestException(
        'Sales must be submitted before they can be rejected.',
      );
    }
    const result = await this.menuProductionModel.updateMany(
      {
        ...filter,
        approvalStatus: { $in: ['pending', 'approved', 'rejected'] },
        storeRequestStatus: { $in: ['not-requested', 'requested'] },
        storeFulfillmentCompletedAt: null,
        'storeFulfillmentItems.0': { $exists: false },
      },
      {
        $set: {
          salesApprovalStatus: 'rejected',
          storeRequestStatus: 'not-requested',
          salesRejectionReason: reason,
          salesRejectedBy: actor.name,
          salesRejectedAt: new Date(),
          financeCostStatus: 'pending',
          financeSalesStatus: 'pending',
        },
        $unset: {
          sellingPricePerPax: 1,
          sellingQuantity: 1,
          estimatedRevenue: 1,
          groupSales: 1,
          salesInputBy: 1,
          salesApprovedBy: 1,
          salesApprovedAt: 1,
        },
      },
    );
    if (result.matchedCount !== menus.length)
      throw new ConflictException(
        'The MPR changed while rejecting sales. Refresh the list.',
      );
    const first = menus[0];
    await this.notificationsService
      .createHierarchicalNotification(
        actor.id,
        'Sales Correction Required',
        `Sales for ${first.productionCode ?? 'MPR'} were returned by ${actor.name}: ${reason}`,
        first.site || 'global',
        'admin-site',
        'ADMIN_SITE_MENU_PRODUCTION_SALES',
        { productionCode: first.productionCode, reason },
      )
      .catch((error) =>
        this.logger.error(
          `Sales rejection notification failed: ${this.errorMessage(error)}`,
        ),
      );
    return { updatedCount: result.matchedCount };
  }

  async updateSalesDetails(
    id: string,
    input: UpdateMenuProductionSalesDetailsDto,
    site?: string,
    salesInputBy?: string,
  ) {
    const sellingPricePerPax = Number(input.sellingPricePerPax);
    const sellingQuantity = Number(input.sellingQuantity);
    const actor = salesInputBy?.trim();
    if (
      !Number.isFinite(sellingPricePerPax) ||
      !Number.isFinite(sellingQuantity)
    ) {
      throw new BadRequestException('Sales details must be valid numbers.');
    }
    if (!actor) {
      throw new BadRequestException(
        'Admin identity is required for sales input.',
      );
    }

    const updated = await this.menuProductionModel.findOneAndUpdate(
      this.withSiteFilter(
        {
          _id: id,
          salesApprovalStatus: { $ne: 'approved' },
          $or: [
            { salesApprovalStatus: { $in: ['pending', 'rejected'] } },
            {
              salesApprovalStatus: { $exists: false },
              approvalStatus: { $ne: 'approved' },
            },
          ],
          storeRequestStatus: 'not-requested',
          isDraft: { $ne: true },
          groupSales: { $exists: false },
        },
        site,
      ),
      {
        $set: {
          salesApprovalStatus: 'pending',
          storeRequestStatus: 'not-requested',
          sellingPricePerPax,
          sellingQuantity,
          estimatedRevenue: this.roundQuantity(
            sellingPricePerPax * sellingQuantity,
          ),
          salesInputBy: actor,
          financeSalesStatus: 'pending',
        },
        $unset: {
          salesRejectionReason: 1,
          salesRejectedBy: 1,
          salesRejectedAt: 1,
          salesApprovedBy: 1,
          salesApprovedAt: 1,
        },
      },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw new NotFoundException(
        'Pending menu production not found for this site.',
      );
    }
    return updated;
  }

  private calculateGroupSales(
    menus: Array<{ group?: string; portion: number }>,
    groupPrices: Array<{ name: string; sellingPricePerPax: number }>,
  ): MenuProductionGroupSale[] {
    const quantities = new Map<string, number>();
    for (const menu of menus) {
      const name = menu.group?.trim() || '-';
      quantities.set(
        name,
        Math.max(quantities.get(name) ?? 0, Number(menu.portion)),
      );
    }
    const prices = new Map(
      groupPrices.map((entry) => [entry.name.trim(), entry.sellingPricePerPax]),
    );
    if (
      prices.size !== groupPrices.length ||
      prices.size !== quantities.size ||
      [...quantities.keys()].some((name) => !prices.has(name))
    ) {
      throw new BadRequestException(
        'A selling price is required for every menu group.',
      );
    }
    return [...quantities].map(([name, quantity]) => {
      const price = prices.get(name);
      if (
        price === undefined ||
        !Number.isFinite(price) ||
        price < 0 ||
        !Number.isFinite(quantity) ||
        quantity < 0 ||
        !Number.isFinite(price * quantity)
      ) {
        throw new BadRequestException('Group sales values are invalid.');
      }
      return {
        name,
        quantity,
        sellingPricePerPax: price,
        estimatedRevenue: this.roundQuantity(price * quantity),
      };
    });
  }

  async updateBatchSalesDetails(
    productionCode: string,
    input: UpdateMenuProductionBatchSalesDetailsDto,
    site?: string,
    salesInputBy?: string,
  ) {
    const normalizedCode = productionCode?.trim();
    let sellingPricePerPax = Number(input.sellingPricePerPax);
    let sellingQuantity = Number(input.sellingQuantity);
    const actor = salesInputBy?.trim();
    if (!normalizedCode || !actor) {
      throw new BadRequestException(
        'Production code and admin identity are required.',
      );
    }
    const batchFilter = this.withSiteFilter(
      { productionCode: normalizedCode, isDraft: { $ne: true } },
      site,
    );
    const batch = await this.menuProductionModel.find(batchFilter).lean();
    if (!batch.length)
      throw new NotFoundException('Production batch not found for this site.');
    if (
      batch.some(
        (menu) =>
          !['not-requested', 'requested'].includes(menu.storeRequestStatus) ||
          menu.storeFulfillmentCompletedAt ||
          menu.storeFulfillmentItems?.length,
      ) ||
      batch.every((menu) => this.isSalesApproved(menu))
    ) {
      throw new ConflictException(
        'Sales are already approved or this MPR has been processed.',
      );
    }
    let groupSales: MenuProductionGroupSale[] | undefined;
    if (input.groupPrices) {
      groupSales = this.calculateGroupSales(batch, input.groupPrices);
      sellingQuantity = groupSales.reduce(
        (total, entry) => total + entry.quantity,
        0,
      );
      const revenue = groupSales.reduce(
        (total, entry) => total + entry.estimatedRevenue,
        0,
      );
      sellingPricePerPax = sellingQuantity ? revenue / sellingQuantity : 0;
    } else if (batch.some((menu) => menu.groupSales?.length)) {
      throw new ConflictException(
        'A selling price is required for every menu group.',
      );
    }
    if (
      !Number.isFinite(sellingPricePerPax) ||
      !Number.isFinite(sellingQuantity) ||
      sellingPricePerPax < 0 ||
      sellingQuantity < 0 ||
      !Number.isFinite(sellingPricePerPax * sellingQuantity)
    ) {
      throw new BadRequestException(
        'Production batch sales details are invalid.',
      );
    }
    const result = await this.menuProductionModel.updateMany(
      {
        ...batchFilter,
        storeRequestStatus: { $in: ['not-requested', 'requested'] },
        salesApprovalStatus: { $ne: 'approved' },
      },
      {
        $set: {
          storeRequestStatus: 'not-requested',
          sellingPricePerPax,
          sellingQuantity,
          estimatedRevenue: groupSales
            ? this.roundQuantity(
                groupSales.reduce(
                  (total, entry) => total + entry.estimatedRevenue,
                  0,
                ),
              )
            : this.roundQuantity(sellingPricePerPax * sellingQuantity),
          ...(groupSales ? { groupSales } : {}),
          salesInputBy: actor,
          salesApprovalStatus: 'pending',
          financeCostStatus: 'pending',
          financeSalesStatus: 'pending',
        },
        $unset: {
          salesRejectionReason: 1,
          salesRejectedBy: 1,
          salesRejectedAt: 1,
          salesApprovedBy: 1,
          salesApprovedAt: 1,
        },
      },
    );
    if (result.matchedCount !== batch.length) {
      throw new ConflictException(
        'The MPR changed while submitting sales. Refresh the list.',
      );
    }
    const updatedItems = await this.menuProductionModel
      .find(batchFilter)
      .lean();
    const firstItem = updatedItems[0];
    if (firstItem) {
      this.notificationsService
        .createHierarchicalNotification(
          firstItem.createdBy || 'system',
          'Menu Production Ready For Approval',
          `Production batch ${normalizedCode} has completed sales input and is ready for Unit Manager approval.`,
          firstItem.site || 'global',
          'unit.manager',
          'MENU_PRODUCTION_APPROVAL_REQUESTS',
          { productionCode: normalizedCode },
        )
        .catch((error) =>
          this.logger.error(
            `Unit Manager sales submission notification failed: ${this.errorMessage(error)}`,
          ),
        );
    }
    if (firstItem)
      void this.workflowMail
        .notifyMenuProductionsReadyForApproval(
          updatedItems.map((item) => this.toMailRecord(item)),
          `sales-resubmission-${Date.now()}`,
        )
        .catch((error) =>
          this.logger.error(
            `Sales submission approval email failed: ${this.errorMessage(error)}`,
          ),
        );
    return updatedItems;
  }

  async setStoreRequestStatus(
    id: string,
    status: StoreRequestStatus,
    site?: string,
    fulfilledBy?: string,
  ) {
    const filter = this.withSiteFilter({ _id: id }, site);
    let item = await this.menuProductionModel.findOne(filter);
    if (!item) throw new NotFoundException('Menu production not found');
    if (status === 'fulfilled' || item.storeRequestStatus === 'fulfilled') {
      await this.inventory?.assertLegacyStatusAllowed(item.site || site);
    }
    if (
      status === 'requested' &&
      item.storeRequestStatus === 'not-requested' &&
      item.site
    ) {
      const enrolled = await this.enrollPendingFinanceProductions(
        item.site,
        item.productionCode
          ? { productionCode: item.productionCode }
          : { _id: item._id },
      );
      if (enrolled) {
        item = await this.menuProductionModel.findOne(filter);
        if (!item) throw new NotFoundException('Menu production not found');
      }
    }
    if (
      (status === 'requested' || status === 'fulfilled') &&
      !this.isSalesApproved(item)
    ) {
      throw new BadRequestException(
        'Unit Manager sales approval is not complete.',
      );
    }
    if (
      (status === 'requested' || status === 'fulfilled') &&
      item.financeApprovalRequired &&
      (item.financeCostStatus !== 'approved' ||
        item.financeSalesStatus !== 'approved')
    ) {
      throw new BadRequestException('Finance approval is not complete.');
    }
    if (status === 'requested') {
      if (item.approvalStatus !== 'approved') {
        throw new BadRequestException('Menu production is not approved yet.');
      }
    }
    if (status === 'requested' || status === 'fulfilled') {
      const unfinished = await this.menuProductionModel.countDocuments({
        ...(item.productionCode
          ? {
              productionCode: item.productionCode,
              productionDate: item.productionDate,
              site: item.site,
            }
          : { _id: item._id }),
        isDraft: { $ne: true },
        $or: [
          { approvalStatus: { $ne: 'approved' } },
          { salesApprovalStatus: { $in: ['pending', 'rejected'] } },
          {
            financeApprovalRequired: true,
            $or: [
              { financeCostStatus: { $ne: 'approved' } },
              { financeSalesStatus: { $ne: 'approved' } },
            ],
          },
        ],
      });
      if (unfinished)
        throw new BadRequestException(
          'The complete batch must finish approval before Storekeeper processing.',
        );
    }
    if (status === 'fulfilled') {
      if (item.approvalStatus !== 'approved') {
        throw new BadRequestException('Menu production is not approved yet.');
      }
      if (item.storeRequestStatus !== 'requested') {
        throw new BadRequestException(
          'Store request has not been submitted yet.',
        );
      }
    }
    if (status === 'cancelled') {
      throw new BadRequestException(
        'Cancel store requests through the batch cancellation flow.',
      );
    }
    item.storeRequestStatus = status;
    if (status === 'fulfilled') {
      const targetSite = item.site || site || 'global';

      this.notificationsService
        .createHierarchicalNotification(
          'system',
          'Store Request Materials Ready',
          `The materials for production batch ${item.productionCode || 'N/A'} have been fulfilled and are ready for pickup.`,
          targetSite, // ðŸŒŸ Updated to ensure it hits your specific site filter block
          'chef',
          'STORE_REQUEST_RECORDS',
          { productionCode: item.productionCode },
        )
        .catch((err) =>
          this.logger.error(
            `Chef fulfillment notification failed: ${this.errorMessage(err)}`,
          ),
        );

      // Your original tracking field logic remains exactly here:
      const actor = fulfilledBy?.trim();
      item.fulfilledBy = actor || 'Unknown user';
      item.storeFulfillmentCompletedAt = new Date();
      item.storeFulfillmentItems = [];
      item.storeFulfillmentNote = undefined;
      item.storeCancelledBy = undefined;
      item.storeCancelledAt = undefined;
      item.storeCancellationReason = undefined;
    } else {
      item.fulfilledBy = undefined;
      item.storeFulfillmentCompletedAt = undefined;
      item.storeFulfillmentItems = [];
      item.storeFulfillmentNote = undefined;
      item.storeCancelledBy = undefined;
      item.storeCancelledAt = undefined;
      item.storeCancellationReason = undefined;
    }
    return item.save();
  }

  async fulfillStoreRequestBatch(
    input: FulfillStoreRequestBatchDto,
    site?: string,
    fulfilledBy?: string,
    options: { allowStatusOverride?: boolean } = {},
  ) {
    const normalizedIds = Array.from(
      new Set(
        (input.menuProductionIds ?? [])
          .map((id) => id?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (normalizedIds.length === 0) {
      throw new BadRequestException('Menu production ids are required.');
    }

    const menus = await this.menuProductionModel
      .find(this.withSiteFilter({ _id: { $in: normalizedIds } }, site))
      .sort({ productionDate: 1, createdAt: -1 })
      .lean();

    if (menus.length !== normalizedIds.length) {
      throw new NotFoundException(
        'One or more menu productions were not found.',
      );
    }

    if (!options.allowStatusOverride) {
      menus.forEach((menu) => {
        if (!this.isSalesApproved(menu)) {
          throw new BadRequestException(
            'Unit Manager sales approval is not complete.',
          );
        }
        if (
          menu.financeApprovalRequired &&
          (menu.financeCostStatus !== 'approved' ||
            menu.financeSalesStatus !== 'approved')
        ) {
          throw new BadRequestException('Finance approval is not complete.');
        }
        if (menu.approvalStatus !== 'approved') {
          throw new BadRequestException('Menu production is not approved yet.');
        }
        if (menu.storeRequestStatus !== 'requested') {
          throw new BadRequestException(
            'Store request has not been submitted yet or is already processed.',
          );
        }
      });
    }

    const batchKeys = Array.from(
      new Set(
        menus.map((menu) =>
          this.buildProductionBatchKey({
            productionDate: menu.productionDate,
            productionCode: menu.productionCode,
            site: menu.site,
            id: String(menu._id ?? menu.id ?? ''),
          }),
        ),
      ),
    );
    if (batchKeys.length !== 1) {
      throw new BadRequestException(
        'All menu productions in a fulfill request must belong to the same batch.',
      );
    }

    const grouped = await this.buildGroupedStoreRequestsFromMenus(
      menus,
      this.normalizeSite(site),
    );
    const batch = grouped[0];
    if (!batch || batch.summary.length === 0) {
      throw new BadRequestException(
        'Selected batch has no planned raw materials to fulfill.',
      );
    }

    const actualItems = new Map<string, FulfillStoreRequestBatchItemDto[]>();
    input.items.forEach((item) => {
      const key = this.buildStoreFulfillmentItemKey(
        item.productCode,
        item.name,
        item.unitOfMeasures,
        item.vendor,
        item.vendorSite,
      );
      if (!key) {
        throw new BadRequestException(
          'Each fulfillment item must be identifiable.',
        );
      }
      if (
        actualItems.has(key) &&
        item.productCode.trim().toUpperCase() !== 'NMP'
      ) {
        throw new BadRequestException(
          `Duplicate fulfillment item submitted for ${item.productCode}.`,
        );
      }
      actualItems.set(key, [...(actualItems.get(key) ?? []), item]);
    });

    const fulfillmentItems: StoreFulfillmentIngredient[] = batch.summary.map(
      (plannedItem) => {
        const key = this.buildStoreFulfillmentItemKey(
          plannedItem.productCode,
          plannedItem.name,
          plannedItem.unitOfMeasures,
          plannedItem.vendor,
          plannedItem.vendorSite,
        );
        const actualItem = key ? actualItems.get(key)?.shift() : undefined;
        if (!actualItem) {
          throw new BadRequestException(
            `Missing actual quantity for ${plannedItem.productCode || plannedItem.name}.`,
          );
        }

        const plannedQty = this.roundQuantity(Number(plannedItem.qty));
        const actualQty = this.roundQuantity(Number(actualItem.actualQty));
        const varianceQty = this.roundQuantity(actualQty - plannedQty);
        const plannedPrice = Number.isFinite(Number(plannedItem.price))
          ? Number(plannedItem.price)
          : undefined;
        const submittedActualPrice = Number(actualItem.actualPrice);
        const actualPrice = Number.isFinite(submittedActualPrice)
          ? submittedActualPrice
          : plannedPrice;
        const variancePrice =
          actualPrice !== undefined && plannedPrice !== undefined
            ? this.roundQuantity(actualPrice - plannedPrice)
            : undefined;
        const plannedIngredientCost = Number.isFinite(
          Number(
            plannedItem.plannedIngredientCost ?? plannedItem.ingredientCost,
          ),
        )
          ? Number(
              plannedItem.plannedIngredientCost ?? plannedItem.ingredientCost,
            )
          : undefined;
        const actualIngredientCost =
          actualPrice !== undefined
            ? this.roundQuantity(actualPrice * actualQty)
            : undefined;
        const normalizedReason = actualItem.reason?.trim();
        if (
          (varianceQty !== 0 ||
            (variancePrice !== undefined && variancePrice !== 0)) &&
          !normalizedReason
        ) {
          throw new BadRequestException(
            `Variance reason is required for ${plannedItem.productCode || plannedItem.name}.`,
          );
        }

        if (!actualItems.get(key)?.length) actualItems.delete(key);
        return {
          productCode: plannedItem.productCode,
          name: plannedItem.name,
          unitOfMeasures: plannedItem.unitOfMeasures,
          plannedQty,
          actualQty,
          varianceQty,
          vendor: plannedItem.vendor,
          vendorSite: plannedItem.vendorSite,
          price: plannedItem.price,
          ingredientCost: plannedIngredientCost,
          plannedIngredientCost,
          actualIngredientCost,
          plannedPrice,
          actualPrice,
          variancePrice,
          reason: normalizedReason || undefined,
        };
      },
    );

    Array.from(actualItems.values())
      .flat()
      .forEach((actualItem) => {
        const actualQty = this.roundQuantity(Number(actualItem.actualQty));
        const actualPrice = Number.isFinite(Number(actualItem.actualPrice))
          ? Number(actualItem.actualPrice)
          : undefined;
        const actualIngredientCost =
          actualPrice !== undefined
            ? this.roundQuantity(actualPrice * actualQty)
            : undefined;
        const normalizedReason = actualItem.reason?.trim();
        if (!Number.isFinite(actualQty) || actualQty <= 0) {
          throw new BadRequestException(
            `Actual qty for added ingredient ${actualItem.productCode || actualItem.name} must be greater than 0.`,
          );
        }
        if (!normalizedReason) {
          throw new BadRequestException(
            `Reason is required for added ingredient ${actualItem.productCode || actualItem.name}.`,
          );
        }

        fulfillmentItems.push({
          productCode: actualItem.productCode,
          name: actualItem.name,
          unitOfMeasures: actualItem.unitOfMeasures,
          vendor: actualItem.vendor?.trim() || undefined,
          vendorSite: actualItem.vendorSite?.trim() || undefined,
          plannedQty: 0,
          actualQty,
          varianceQty: actualQty,
          ingredientCost: 0,
          plannedIngredientCost: 0,
          actualIngredientCost,
          plannedPrice: 0,
          actualPrice,
          variancePrice: actualPrice,
          reason: normalizedReason,
        });
      });

    const actor = fulfilledBy?.trim() || 'Unknown user';
    const completedAt = new Date();
    const note = input.note?.trim();

    const updateFilter: Record<string, unknown> = {
      _id: { $in: normalizedIds },
    };
    if (!options.allowStatusOverride) {
      updateFilter.approvalStatus = 'approved';
      updateFilter.salesApprovalStatus = { $nin: ['pending', 'rejected'] };
      updateFilter.storeRequestStatus = 'requested';
      updateFilter.$or = [
        { financeApprovalRequired: { $ne: true } },
        { financeCostStatus: 'approved', financeSalesStatus: 'approved' },
      ];
    }

    const persist = async (session?: ClientSession) => {
      if (session)
        await this.assertInventoryBatch(menus, normalizedIds, session);
      const updateResult = await this.menuProductionModel.updateMany(
        this.withSiteFilter(
          session
            ? {
                $and: [updateFilter, this.inventorySnapshotFilter(menus)],
              }
            : updateFilter,
          site,
        ),
        {
          $set: {
            storeRequestStatus: 'fulfilled',
            fulfilledBy: actor,
            storeFulfillmentItems: fulfillmentItems,
            storeFulfillmentCompletedAt: completedAt,
            ...(note ? { storeFulfillmentNote: note } : {}),
          },
          $unset: {
            ...(note ? {} : { storeFulfillmentNote: 1 }),
            storeCancelledBy: 1,
            storeCancelledAt: 1,
            storeCancellationReason: 1,
          },
        },
        ...(session ? [{ session }] : []),
      );
      const completedCount = options.allowStatusOverride
        ? updateResult.matchedCount
        : updateResult.modifiedCount;
      if (completedCount !== normalizedIds.length) {
        throw new BadRequestException(
          'Store request was already completed or cancelled by another user. Please refresh the list.',
        );
      }
      if (session && this.inventory) {
        await this.inventory.recordIssue(
          menus[0].site || site || '',
          batchKeys[0],
          menus[0].productionDate,
          normalizedIds,
          fulfillmentItems,
          actor,
          menus[0].storeFulfillmentCompletedAt,
          session,
        );
      }
    };
    if (this.inventory)
      await this.inventory.withSite(menus[0].site || site, persist);
    else await persist();

    return {
      productionDate: batch.date,
      productionCode: batch.productionCode,
      fulfilledCount: normalizedIds.length,
      fulfilledBy: actor,
      completedAt: completedAt.toISOString(),
    };
  }

  async cancelStoreRequestBatch(
    input: CancelStoreRequestBatchDto,
    site?: string,
    cancelledBy?: string,
    options: { allowStatusOverride?: boolean } = {},
  ) {
    const normalizedIds = Array.from(
      new Set(
        (input.menuProductionIds ?? [])
          .map((id) => id?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (normalizedIds.length === 0) {
      throw new BadRequestException('Menu production ids are required.');
    }

    const reason = input.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Cancellation reason is required.');
    }

    const menus = await this.menuProductionModel
      .find(this.withSiteFilter({ _id: { $in: normalizedIds } }, site))
      .sort({ productionDate: 1, createdAt: -1 })
      .lean();

    if (menus.length !== normalizedIds.length) {
      throw new NotFoundException(
        'One or more menu productions were not found.',
      );
    }

    if (!options.allowStatusOverride) {
      menus.forEach((menu) => {
        if (menu.approvalStatus !== 'approved') {
          throw new BadRequestException('Menu production is not approved yet.');
        }
        if (menu.storeRequestStatus !== 'requested') {
          throw new BadRequestException(
            'Store request has not been submitted yet or is already processed.',
          );
        }
      });
    }

    const batchKeys = Array.from(
      new Set(
        menus.map((menu) =>
          this.buildProductionBatchKey({
            productionDate: menu.productionDate,
            productionCode: menu.productionCode,
            site: menu.site,
            id: String(menu._id ?? menu.id ?? ''),
          }),
        ),
      ),
    );
    if (batchKeys.length !== 1) {
      throw new BadRequestException(
        'All menu productions in a cancellation request must belong to the same batch.',
      );
    }

    const actor = cancelledBy?.trim() || 'Unknown user';
    const cancelledAt = new Date();

    const persist = async (session?: ClientSession) => {
      if (session)
        await this.assertInventoryBatch(menus, normalizedIds, session);
      const result = await this.menuProductionModel.updateMany(
        this.withSiteFilter(
          session
            ? this.inventorySnapshotFilter(menus)
            : { _id: { $in: normalizedIds } },
          site,
        ),
        {
          $set: {
            storeRequestStatus: 'cancelled',
            storeCancelledBy: actor,
            storeCancelledAt: cancelledAt,
            storeCancellationReason: reason,
          },
          $unset: {
            fulfilledBy: 1,
            storeFulfillmentItems: 1,
            storeFulfillmentCompletedAt: 1,
            storeFulfillmentNote: 1,
          },
        },
        ...(session ? [{ session }] : []),
      );
      if (session) {
        if (result.matchedCount !== normalizedIds.length) {
          throw new ConflictException(
            'This batch changed. Refresh before cancelling.',
          );
        }
        await this.inventory!.recordIssue(
          menus[0].site || site || '',
          batchKeys[0],
          menus[0].productionDate,
          normalizedIds,
          [],
          actor,
          menus[0].storeFulfillmentCompletedAt,
          session,
        );
      }
    };
    if (this.inventory)
      await this.inventory.withSite(menus[0].site || site, persist);
    else await persist();

    const firstMenu = menus[0];
    return {
      productionDate: firstMenu?.productionDate,
      productionCode: this.normalizeOptionalProductionCode(
        firstMenu?.productionCode,
      ),
      cancelledCount: normalizedIds.length,
      cancelledBy: actor,
      cancelledAt: cancelledAt.toISOString(),
      reason,
    };
  }

  async deleteBatch(input: DeleteMenuProductionBatchDto, site?: string) {
    const ids = Array.from(
      new Set(
        (input.menuProductionIds ?? []).map((id) => id?.trim()).filter(Boolean),
      ),
    );
    if (
      !ids.length ||
      ids.length > 1000 ||
      ids.some((id) => !Types.ObjectId.isValid(id))
    ) {
      throw new BadRequestException('Valid menu production ids are required.');
    }
    const reason = input.reason?.trim();
    if (!reason || reason.length < 3 || reason.length > 1000) {
      throw new BadRequestException(
        'A deletion reason between 3 and 1000 characters is required.',
      );
    }

    const menus = await this.menuProductionModel
      .find(this.withSiteFilter({ _id: { $in: ids } }, site))
      .lean();
    if (menus.length !== ids.length) {
      throw new NotFoundException(
        'One or more menu productions were not found. Refresh the production list.',
      );
    }
    if (menus.some((menu) => menu.isDraft)) {
      throw new BadRequestException(
        'Only submitted MPRs can be deleted from production records.',
      );
    }
    const batchKeys = new Set(
      menus.map((menu) =>
        this.buildProductionBatchKey({
          productionDate: menu.productionDate,
          productionCode: menu.productionCode,
          site: menu.site,
          id: String(menu._id),
        }),
      ),
    );
    if (batchKeys.size !== 1) {
      throw new BadRequestException(
        'All deleted menu productions must belong to the same MPR batch.',
      );
    }

    const firstMenu = menus[0];
    const productionCode = this.normalizeOptionalProductionCode(
      firstMenu.productionCode,
    );
    const batchFilter: Record<string, unknown> = {
      ...(productionCode ? { productionCode } : { _id: firstMenu._id }),
      productionDate: firstMenu.productionDate,
      site: firstMenu.site || { $in: [null, ''] },
      isDraft: { $ne: true },
    };
    if (
      (await this.menuProductionModel.countDocuments(batchFilter)) !==
      ids.length
    ) {
      throw new ConflictException(
        'This MPR has changed. Refresh the production list before deleting the entire batch.',
      );
    }

    const remove = async (session?: ClientSession) => {
      await this.inventory?.assertDeletable(ids, session);
      const deleted = await this.menuProductionModel.deleteMany(
        {
          ...batchFilter,
          _id: { $in: ids },
          ...(session ? this.inventorySnapshotFilter(menus) : {}),
        },
        ...(session ? [{ session }] : []),
      );
      if (session && deleted.deletedCount !== ids.length) {
        throw new ConflictException(
          'This batch changed. Refresh before deleting the complete batch.',
        );
      }
      return deleted;
    };
    const result = this.inventory
      ? await this.inventory.withSite(firstMenu.site || site, remove)
      : await remove();
    if (!result.deletedCount) {
      throw new NotFoundException(
        'The MPR was already deleted. Refresh the production list.',
      );
    }
    return {
      productionCode,
      productionDate: firstMenu.productionDate,
      site: firstMenu.site,
      clientName: firstMenu.clientName,
      deletedCount: result.deletedCount,
      reason,
    };
  }

  async cancelPendingMenuProductionBatch(
    input: CancelPendingMenuProductionBatchDto,
    site?: string,
  ) {
    const normalizedIds = Array.from(
      new Set(
        (input.menuProductionIds ?? [])
          .map((id) => id?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (normalizedIds.length === 0) {
      throw new BadRequestException('Menu production ids are required.');
    }

    const menus = await this.menuProductionModel
      .find(this.withSiteFilter({ _id: { $in: normalizedIds } }, site))
      .sort({ productionDate: -1, createdAt: -1 })
      .lean();

    if (menus.length !== normalizedIds.length) {
      throw new NotFoundException(
        'One or more menu productions were not found.',
      );
    }

    menus.forEach((menu) => {
      if (menu.approvalStatus !== 'pending') {
        throw new BadRequestException(
          'Only pending menu productions can be cancelled by Chef.',
        );
      }
    });

    const batchKeys = Array.from(
      new Set(
        menus.map((menu) =>
          this.buildProductionBatchKey({
            productionDate: menu.productionDate,
            productionCode: menu.productionCode,
            site: menu.site,
            id: String(menu._id ?? menu.id ?? ''),
          }),
        ),
      ),
    );
    if (batchKeys.length !== 1) {
      throw new BadRequestException(
        'All cancelled menu productions must belong to the same batch.',
      );
    }

    await this.menuProductionModel.deleteMany(
      this.withSiteFilter({ _id: { $in: normalizedIds } }, site),
    );

    const firstMenu = menus[0];
    return {
      productionDate: firstMenu?.productionDate,
      productionCode: this.normalizeOptionalProductionCode(
        firstMenu?.productionCode,
      ),
      cancelledCount: normalizedIds.length,
    };
  }

  // BACKEND LOGIC: production timeline grouping + approval stats.
  async buildTimeline(
    query: ListMenuProductionsQueryDto,
    site?: string,
    unitManagerId?: string,
  ) {
    await this.backfillMissingMenuProductionCodes();

    const filter: Record<string, unknown> = { isDraft: { $ne: true } };
    const andFilters: Record<string, unknown>[] = [];
    const siteFilter = this.buildSiteFilter(site);
    if (Object.keys(siteFilter).length) {
      andFilters.push(siteFilter);
    }
    const unitManagerFilter = this.buildUnitManagerFilter(unitManagerId);
    if (Object.keys(unitManagerFilter).length) {
      andFilters.push(unitManagerFilter);
    }
    if (query.search?.trim()) {
      const text = query.search.trim();
      andFilters.push({
        $or: [
          { productionCode: new RegExp(this.escapeRegExp(text), 'i') },
          { menuName: new RegExp(this.escapeRegExp(text), 'i') },
          { category: new RegExp(this.escapeRegExp(text), 'i') },
        ],
      });
    }
    if (andFilters.length) {
      filter.$and = andFilters;
    }
    if (query.approvalStatus) filter.approvalStatus = query.approvalStatus;
    if (query.storeRequestStatus)
      filter.storeRequestStatus = query.storeRequestStatus;
    if (query.productionDate) filter.productionDate = query.productionDate;

    const items = await this.menuProductionModel
      .find(filter)
      .sort({ productionDate: -1, createdAt: -1 })
      .lean();

    const recipeIds = Array.from(
      new Set(
        items
          .map((item) => this.normalizeOptionalRecipeId(item.recipeId))
          .filter((value): value is string => Boolean(value)),
      ),
    );
    const recipeCodeById = new Map<string, string>();
    const recipeVersionById = new Map<string, number>();
    if (recipeIds.length) {
      const recipes = await this.recipeModel
        .find({ _id: { $in: recipeIds } })
        .select({ recipeCode: 1, version: 1 })
        .lean();
      recipes.forEach((recipe) => {
        const normalizedRecipeId = this.normalizeOptionalRecipeId(
          String(recipe._id ?? ''),
        );
        const recipeCode = this.normalizeOptionalRecipeCode(recipe.recipeCode);
        if (!normalizedRecipeId) return;
        if (recipeCode) recipeCodeById.set(normalizedRecipeId, recipeCode);
        recipeVersionById.set(
          normalizedRecipeId,
          this.normalizeRecipeVersion(recipe.version),
        );
      });
    }

    const grouped = new Map<string, TimelineGroup>();
    items.forEach((item) => {
      const date = item.productionDate;
      const groupKey = this.buildProductionBatchKey({
        productionDate: date,
        productionCode: item.productionCode,
        site: item.site,
        id: String(item._id ?? item.id ?? ''),
      });
      const bucket = grouped.get(groupKey) ?? {
        date,
        productionCode: this.normalizeOptionalProductionCode(
          item.productionCode,
        ),
        items: [],
      };
      const recipeId = this.normalizeOptionalRecipeId(item.recipeId);
      bucket.items.push({
        id: String(item._id ?? item.id ?? ''),
        productionCode: item.productionCode,
        recipeId,
        recipeCode:
          this.normalizeOptionalRecipeCode(item.recipeCode) ??
          (recipeId ? recipeCodeById.get(recipeId) : undefined),
        recipeVersion: this.normalizeRecipeVersion(
          item.recipeVersion ??
            (recipeId ? recipeVersionById.get(recipeId) : undefined),
        ),
        menuName: item.menuName,
        category: item.category,
        portion: item.portion,
        cost: Number.isFinite(Number(item.cost))
          ? Number(item.cost)
          : undefined,
        approvalStatus: item.approvalStatus,
        reviewedBy: item.reviewedBy,
      });
      grouped.set(groupKey, bucket);
    });

    const groups = Array.from(grouped.values()).sort((a, b) => {
      const byDate = b.date.localeCompare(a.date);
      if (byDate !== 0) return byDate;
      return (b.productionCode ?? '').localeCompare(a.productionCode ?? '');
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const totalGroups = groups.length;
    const totalPages = Math.max(1, Math.ceil(totalGroups / limit));
    const start = (page - 1) * limit;
    const pagedGroups = groups.slice(start, start + limit);

    const stats: TimelineStats = {
      approved: items.filter((item) => item.approvalStatus === 'approved')
        .length,
      pending: items.filter((item) => item.approvalStatus === 'pending').length,
      rejected: items.filter((item) => item.approvalStatus === 'rejected')
        .length,
      total: items.length,
    };

    return {
      stats,
      items: pagedGroups,
      page,
      limit,
      totalGroups,
      totalPages,
    };
  }

  // BACKEND LOGIC: compute ingredient multipliers + summary for store requests.
  async buildStoreRequestGroups(
    query: ListMenuProductionsQueryDto,
    site?: string,
    unitManagerId?: string,
    approvalReady = false,
    financeControllerId?: string,
  ) {
    const requestedSite = this.normalizeSite(site);

    const filter: Record<string, unknown> = { isDraft: { $ne: true } };
    const andFilters: Record<string, unknown>[] = [];
    if (financeControllerId) {
      const assignedSites =
        (await this.sites?.findFinanceControllerSites(financeControllerId)) ??
        [];
      andFilters.push({ site: { $in: assignedSites } });
      if (query.view === 'finance-approval') {
        for (const assignedSite of assignedSites) {
          if (!requestedSite || assignedSite === requestedSite) {
            await this.enrollPendingFinanceProductions(assignedSite);
          }
        }
        andFilters.push({ financeControllerIds: financeControllerId });
      }
    }
    const siteFilter = this.buildSiteFilter(site);
    if (Object.keys(siteFilter).length) {
      andFilters.push(siteFilter);
    }
    const unitManagerFilter = this.buildUnitManagerFilter(unitManagerId);
    if (Object.keys(unitManagerFilter).length) {
      andFilters.push(unitManagerFilter);
    }
    if (query.search?.trim()) {
      const text = query.search.trim();
      andFilters.push({
        $or: [
          { productionCode: new RegExp(this.escapeRegExp(text), 'i') },
          { menuName: new RegExp(this.escapeRegExp(text), 'i') },
          { category: new RegExp(this.escapeRegExp(text), 'i') },
        ],
      });
    }
    if (andFilters.length) {
      filter.$and = andFilters;
    }
    if (approvalReady && query.view !== 'approval') {
      andFilters.push({
        salesRejectionReason: { $exists: false },
        sellingPricePerPax: { $type: 'number', $gte: 0 },
        sellingQuantity: { $type: 'number', $gte: 0 },
      });
      filter.$and = andFilters;
    }
    if (query.view === 'finance-approval') {
      andFilters.push({
        financeApprovalRequired: true,
      });
      filter.$and = andFilters;
    }
    if (query.view === 'sales') {
      andFilters.push({ storeRequestStatus: 'not-requested' });
      filter.$and = andFilters;
    }
    const requestedApprovalStatus = query.approvalStatus;
    if (query.storeRequestStatus)
      filter.storeRequestStatus = query.storeRequestStatus;
    if (query.view === 'history')
      filter.storeRequestStatus = { $in: ['fulfilled', 'cancelled'] };
    const productionDateFilter = this.buildProductionDateFilter(query);
    if (productionDateFilter) {
      filter.productionDate = productionDateFilter;
    }

    if (query.page || query.limit || query.view || query.summaryOnly) {
      const result = (
        await this.menuProductionModel.aggregate<ProductionBatchPage>(
          productionBatchPagePipeline(filter, query),
        )
      )[0];
      if (query.summaryOnly) {
        return {
          items: [] as StoreRequestGroup[],
          total: result?.total[0]?.count ?? 0,
          clients: result?.clients.map((item) => item._id) ?? [],
        };
      }
      const ids = result?.items.flatMap((batch) => batch.ids) ?? [];
      const menus = ids.length
        ? await this.menuProductionModel
            .find({ $and: [filter, { _id: { $in: ids } }] })
            .sort({
              productionDate: 1,
              createdAt: -1,
              ...(query.view === 'storekeeper-quick-view' ? { _id: 1 } : {}),
            })
            .lean()
        : [];
      const groups = await this.buildGroupedStoreRequestsFromMenus(
        menus,
        requestedSite,
      );
      const order = new Map(
        result?.items.map((batch, index) => [
          `${batch._id.site}__${batch._id.date}__${batch._id.code}`,
          index,
        ]),
      );
      groups.sort(
        (a, b) =>
          (order.get(
            `${a.site ?? ''}__${a.date}__${a.productionCode ?? a.items[0]?.id}`,
          ) ?? 0) -
          (order.get(
            `${b.site ?? ''}__${b.date}__${b.productionCode ?? b.items[0]?.id}`,
          ) ?? 0),
      );
      return {
        items: groups,
        total: result?.total[0]?.count ?? 0,
        clients: result?.clients.map((item) => item._id) ?? [],
      };
    }

    const items = await this.menuProductionModel
      .find(filter)
      .sort({ productionDate: 1, createdAt: -1 })
      .lean();

    if (items.length === 0) {
      return { items: [] as StoreRequestGroup[] };
    }

    const grouped = await this.buildGroupedStoreRequestsFromMenus(
      items,
      requestedSite,
    );

    const filteredGroups = requestedApprovalStatus
      ? grouped.filter((group) =>
          group.items.some(
            (item) => item.approvalStatus === requestedApprovalStatus,
          ),
        )
      : grouped;

    return { items: filteredGroups };
  }

  async buildAnalyticsProductionGroups(
    startDate: string,
    endDate: string,
    site?: string | string[],
    clientId?: string,
  ) {
    if (Array.isArray(site) && site.length === 0)
      return [] as StoreRequestGroup[];
    const items = await this.menuProductionModel
      .find({
        isDraft: { $ne: true },
        productionDate: { $gte: startDate, $lte: endDate },
        ...(Array.isArray(site)
          ? { $or: site.map((code) => this.buildSiteFilter(code)) }
          : this.buildSiteFilter(site)),
        ...(clientId?.trim() ? { clientId: clientId.trim() } : {}),
      })
      .sort({ productionDate: 1, createdAt: -1 })
      .lean();
    if (!items.length) return [] as StoreRequestGroup[];
    return this.buildGroupedStoreRequestsFromMenus(
      items,
      typeof site === 'string' ? this.normalizeSite(site) : undefined,
    );
  }

  async editIngredientSrQty(
    dto: {
      qty: number;
      sources: Array<{
        menuId: string;
        ingredientIndex: number;
        qty: number;
        version: string;
      }>;
    },
    site?: string,
    unitManagerId?: string,
  ) {
    if (
      !dto ||
      !Number.isFinite(dto.qty) ||
      dto.qty < 0 ||
      this.roundQuantity(dto.qty) !== dto.qty ||
      !Array.isArray(dto.sources) ||
      !dto.sources.length ||
      !Number.isSafeInteger(
        Math.round(dto.qty * 10 ** QUANTITY_DECIMAL_PLACES),
      ) ||
      dto.sources.some(
        (source) =>
          !source ||
          typeof source.menuId !== 'string' ||
          typeof source.version !== 'string' ||
          !Number.isInteger(source.ingredientIndex) ||
          source.ingredientIndex < 0 ||
          !Number.isFinite(source.qty) ||
          source.qty < 0,
      )
    ) {
      throw new BadRequestException('Enter a valid non-negative SR quantity.');
    }

    const ids = [...new Set(dto.sources.map((source) => source.menuId))];
    if (ids.some((id) => !Types.ObjectId.isValid(id)))
      throw new BadRequestException('Invalid menu.');
    const menus = await this.menuProductionModel.find({
      _id: { $in: ids },
      ...(site ? { site } : {}),
    });
    if (menus.length !== ids.length)
      throw new BadRequestException('Menu unavailable.');
    const first = menus[0];
    const batch = await this.menuProductionModel
      .find({
        site: first.site,
        productionDate: first.productionDate,
        ...(first.productionCode
          ? { productionCode: first.productionCode }
          : { _id: first._id }),
        isDraft: { $ne: true },
      })

      .lean();
    const groups = await this.buildGroupedStoreRequestsFromMenus(batch, site);
    const rows = groups.flatMap((group) =>
      group.items.flatMap((item) => item.ingredients),
    );
    const target = rows.find((row) =>
      row.editSources?.some(
        (source) =>
          source.menuId === dto.sources[0].menuId &&
          source.ingredientIndex === dto.sources[0].ingredientIndex,
      ),
    );
    if (!target) throw new BadRequestException('Ingredient unavailable.');
    const normalize = (value?: string) => (value ?? '').trim().toLowerCase();
    const isIt =
      target.ingredientType === 'IT' ||
      (!target.ingredientType &&
        target.productCode.toUpperCase().startsWith('IT'));
    const groupByPrice = batch.some(
      (menu) => menu.costCalculationVersion === 2,
    );
    const contributors =
      isIt && target.productCode.toUpperCase() !== 'NMP'
        ? rows.filter(
            (row) =>
              normalize(row.productCode || row.name) ===
                normalize(target.productCode || target.name) &&
              normalize(row.unitOfMeasures) ===
                normalize(target.unitOfMeasures) &&
              normalize(row.vendor) === normalize(target.vendor) &&
              (!groupByPrice || row.price === target.price),
          )
        : [target];
    const expectedSources = contributors.flatMap(
      (row) => row.editSources ?? [],
    );
    if (
      expectedSources.length !== dto.sources.length ||
      expectedSources.some(
        (source) =>
          !source.pending ||
          !dto.sources.some(
            (input) =>
              input.menuId === source.menuId &&
              input.ingredientIndex === source.ingredientIndex &&
              input.version === source.version &&
              input.qty === source.qty,
          ),
      )
    ) {
      throw new ConflictException(
        'Menu changed. Reload before editing SR Qty.',
      );
    }
    const normalizedUnitManagerId = this.normalizeOptionalUserId(unitManagerId);
    if (
      normalizedUnitManagerId &&
      menus.some(
        (menu) =>
          menu.unitManagerId != null &&
          menu.unitManagerId !== '' &&
          String(menu.unitManagerId) !== normalizedUnitManagerId,
      )
    )
      throw new BadRequestException(
        'Menu is assigned to another Unit Manager.',
      );
    const scale = 10 ** QUANTITY_DECIMAL_PLACES;
    const targetUnits = BigInt(Math.round(dto.qty * scale));
    // Rebuild weights from the submitted recipe snapshot on every edit.
    const originalWeights = dto.sources.map((source) => {
      const original = expectedSources.find(
        (item) =>
          item.menuId === source.menuId &&
          item.ingredientIndex === source.ingredientIndex,
      )!.originalQty;
      const units = Math.round(original * scale);
      if (!Number.isSafeInteger(units) || units < 0)
        throw new BadRequestException(
          'Original ingredient quantity is invalid.',
        );
      return BigInt(units);
    });
    const originalTotal = originalWeights.reduce(
      (sum, weight) => sum + weight,
      0n,
    );
    const weights =
      originalTotal > 0n ? originalWeights : originalWeights.map(() => 1n);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0n);
    const allocations = dto.sources.map((source, position) => {
      const numerator = targetUnits * weights[position];
      return {
        source,
        position,
        units: numerator / totalWeight,
        remainder: numerator % totalWeight,
      };
    });
    const remainder = Number(
      targetUnits - allocations.reduce((sum, item) => sum + item.units, 0n),
    );
    // Allocate whole micro-units by largest remainder, with stable tie-breaking.
    const ranked = [...allocations].sort(
      (left, right) =>
        Number(right.remainder - left.remainder) ||
        right.position - left.position,
    );
    for (const allocation of ranked.slice(0, remainder)) allocation.units += 1n;
    const seen = new Set<string>();
    for (const { source, units } of allocations) {
      const menu = menus.find((item) => String(item._id) === source.menuId)!;
      const key = `${source.menuId}/${source.ingredientIndex}`;
      if (
        seen.has(key) ||
        !Number.isInteger(source.ingredientIndex) ||
        source.ingredientIndex < 0 ||
        !Number.isFinite(source.qty) ||
        source.qty < 0
      )
        throw new BadRequestException('Invalid ingredient.');
      seen.add(key);
      if (
        menu.approvalStatus !== 'pending' ||
        (menu as unknown as { updatedAt: Date }).updatedAt.toISOString() !==
          source.version
      )
        throw new ConflictException(
          'Menu changed. Reload before editing SR Qty.',
        );
      menu.srQuantityOverrides = {
        ...menu.srQuantityOverrides,
        [String(source.ingredientIndex)]: Number(units) / scale,
      };
    }
    const updatedGroups = await this.buildGroupedStoreRequestsFromMenus(
      menus.map((menu) => menu.toObject()),
      site,
    );
    for (const menu of menus) {
      const calculated = updatedGroups
        .flatMap((group) => group.items)
        .find((item) => item.id === String(menu._id));
      const cost = calculated?.estimatedCost;
      if (cost == null || !Number.isFinite(cost))
        throw new BadRequestException('Unable to calculate ingredient cost.');
      menu.cost = cost;
      menu.estimatedTotalCost = cost;
      menu.estimatedCostPerPax = menu.portion > 0 ? cost / menu.portion : 0;
    }
    await this.commitSrQuantityEdit(menus, dto.sources);
    return { success: true };
  }

  // Stage every target before publishing the commit decision on the anchor document.
  // This journal supports standalone MongoDB and can finish an interrupted write on retry.
  private async commitSrQuantityEdit(
    menus: MenuProductionDocument[],
    sources: Array<{ menuId: string; version: string }>,
  ) {
    const ordered = [...menus].sort((left, right) =>
      String(left._id).localeCompare(String(right._id)),
    );
    const anchorId = String(ordered[0]._id);
    const edit: SrQuantityEdit = {
      id: new Types.ObjectId().toString(),
      anchorId,
      phase: 'preparing',
      startedAt: Date.now(),
      targets: ordered.map((menu) => ({
        id: String(menu._id),
        version: sources.find((source) => source.menuId === String(menu._id))!
          .version,
        values: {
          srQuantityOverrides: menu.srQuantityOverrides!,
          cost: menu.cost,
          estimatedTotalCost: menu.estimatedTotalCost!,
          estimatedCostPerPax: menu.estimatedCostPerPax!,
        },
      })),
    };
    try {
      for (const target of edit.targets!) {
        const claim = await this.menuProductionModel.updateOne(
          {
            _id: target.id,
            updatedAt: new Date(target.version),
            approvalStatus: 'pending',
            srQuantityEdit: { $exists: false },
          },
          {
            $set: {
              srQuantityEdit:
                target.id === anchorId ? edit : { id: edit.id, anchorId },
            },
          },
          { timestamps: false },
        );
        if (claim.modifiedCount !== 1)
          throw new ConflictException(
            'Menu changed. Reload before editing SR Qty.',
          );
      }
      const commit = await this.menuProductionModel.updateOne(
        {
          _id: anchorId,
          'srQuantityEdit.id': edit.id,
          'srQuantityEdit.phase': 'preparing',
        },
        { $set: { 'srQuantityEdit.phase': 'committed' } },
        { timestamps: false },
      );
      if (commit.modifiedCount !== 1)
        throw new ConflictException(
          'SR Qty edit expired. Reload before editing.',
        );
    } catch (error) {
      // Read the durable decision even if the commit response was lost.
      const anchor = await this.menuProductionModel.findById(anchorId).lean();
      if (
        anchor?.srQuantityEdit?.id === edit.id &&
        anchor.srQuantityEdit.phase === 'committed'
      ) {
        await this.finishSrQuantityEdit(anchor.srQuantityEdit);
        return;
      }
      await this.menuProductionModel.updateMany(
        { 'srQuantityEdit.id': edit.id },
        { $unset: { srQuantityEdit: 1 } },
        { timestamps: false },
      );
      throw error;
    }
    await this.finishSrQuantityEdit({ ...edit, phase: 'committed' });
  }

  private async finishSrQuantityEdit(edit: SrQuantityEdit) {
    if (edit.phase === 'committed') {
      // Retire the anchor last so recovery always retains the full committed payload.
      const targets = [...(edit.targets ?? [])].sort(
        (left, right) =>
          Number(left.id === edit.anchorId) -
          Number(right.id === edit.anchorId),
      );
      for (const target of targets) {
        await this.menuProductionModel.updateOne(
          { _id: target.id, 'srQuantityEdit.id': edit.id },
          { $set: target.values, $unset: { srQuantityEdit: 1 } },
        );
      }
      return;
    }
    if (edit.phase === 'preparing') {
      if (Date.now() - (edit.startedAt ?? 0) < 60000)
        throw new ConflictException(
          'SR Qty is being saved. Please retry shortly.',
        );
      const aborted = await this.menuProductionModel.updateOne(
        {
          _id: edit.anchorId,
          'srQuantityEdit.id': edit.id,
          'srQuantityEdit.phase': 'preparing',
        },
        { $set: { 'srQuantityEdit.phase': 'aborted' } },
        { timestamps: false },
      );
      if (!aborted.modifiedCount)
        throw new ConflictException('SR Qty changed. Please retry.');
    }
    await this.menuProductionModel.updateMany(
      { 'srQuantityEdit.id': edit.id, _id: { $ne: edit.anchorId } },
      { $unset: { srQuantityEdit: 1 } },
      { timestamps: false },
    );
    await this.menuProductionModel.updateOne(
      { _id: edit.anchorId, 'srQuantityEdit.id': edit.id },
      { $unset: { srQuantityEdit: 1 } },
      { timestamps: false },
    );
  }

  async listStoreRequestSites() {
    const rawSites = await this.menuProductionModel.distinct('site', {
      approvalStatus: 'approved',
    });

    const normalized = rawSites
      .map((site) => String(site).trim())
      .filter(Boolean);

    return Array.from(new Set(normalized)).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    );
  }

  private async findEligibleRecipesById(
    recipeIds: string[],
  ): Promise<Map<string, EligibleRecipe>> {
    const normalizedIds = Array.from(
      new Set(recipeIds.map((recipeId) => this.normalizeRecipeId(recipeId))),
    );
    if (normalizedIds.length === 0) {
      throw new BadRequestException(
        'Menu production requires a valid approved recipe.',
      );
    }

    const recipes = await this.recipeModel
      .find({
        _id: { $in: normalizedIds },
        approvalStatus: 'approved',
        status: 'active',
        isActive: true,
      })
      .select({
        recipeCode: 1,
        version: 1,
        name: 1,
        category: 1,
        portionSize: 1,
        ingredients: 1,
      })
      .lean();

    const byId = new Map<string, EligibleRecipe>();
    recipes.forEach((recipe) => {
      const normalizedRecipeId = this.normalizeOptionalRecipeId(
        String(recipe._id ?? ''),
      );
      if (!normalizedRecipeId) return;
      byId.set(normalizedRecipeId, {
        id: normalizedRecipeId,
        recipeCode: this.normalizeOptionalRecipeCode(recipe.recipeCode),
        version: this.normalizeRecipeVersion(recipe.version),
        name: recipe.name?.trim() ?? '',
        category: recipe.category?.trim() ?? '',
        portionSize: Number(recipe.portionSize) || 1,
        ingredients: (recipe.ingredients ?? []).map((ingredient) => ({
          ingredientType: ingredient.ingredientType,
          productCode: ingredient.productCode?.trim() ?? '',
          name: ingredient.name?.trim() ?? '',
          unitOfMeasures: ingredient.unitOfMeasures?.trim() ?? '',
          qty: Number(ingredient.qty),
          prodQty: ingredient.prodQty,
          prodUomCode: ingredient.prodUomCode,
          priceUom: ingredient.priceUom,
          foodCost: ingredient.foodCost,
          priceSourceSite: ingredient.priceSourceSite,
          priceSource: ingredient.priceSource,
        })),
      });
    });

    const missingIds = normalizedIds.filter((id) => !byId.has(id));
    if (missingIds.length) {
      throw new BadRequestException(
        `Only approved recipes can be used for menu production. Not eligible recipe ids: ${missingIds.join(', ')}.`,
      );
    }

    return byId;
  }

  private normalizeRecipeId(recipeId: string): string {
    const trimmed = recipeId?.trim();
    if (!trimmed) {
      throw new BadRequestException('Recipe id is required.');
    }
    if (!Types.ObjectId.isValid(trimmed)) {
      throw new BadRequestException(`Invalid recipe id: ${trimmed}.`);
    }
    return new Types.ObjectId(trimmed).toString();
  }

  private normalizeOptionalRecipeId(recipeId?: string): string | undefined {
    const trimmed = recipeId?.trim();
    if (!trimmed) return undefined;
    if (!Types.ObjectId.isValid(trimmed)) return trimmed;
    return new Types.ObjectId(trimmed).toString();
  }

  private normalizeOptionalUserId(
    userId?: string,
    fieldName = 'User id',
  ): string | undefined {
    const trimmed = userId?.trim();
    if (!trimmed) return undefined;
    if (!Types.ObjectId.isValid(trimmed)) {
      throw new BadRequestException(`${fieldName} is invalid.`);
    }
    return new Types.ObjectId(trimmed).toString();
  }

  private normalizeOptionalRecipeCode(recipeCode?: string): string | undefined {
    const trimmed = recipeCode?.trim();
    return trimmed ? trimmed : undefined;
  }

  private normalizeOptionalProductionCode(
    productionCode?: string,
  ): string | undefined {
    const trimmed = productionCode?.trim();
    return trimmed ? trimmed : undefined;
  }

  private inventorySnapshotFilter(
    menus: Array<{
      _id: Types.ObjectId;
      updatedAt?: Date;
      storeRequestStatus: string;
    }>,
  ) {
    return {
      $or: menus.map((menu) => ({
        _id: menu._id,
        updatedAt: menu.updatedAt ?? { $exists: false },
        storeRequestStatus: menu.storeRequestStatus,
      })),
    };
  }

  private async assertInventoryBatch(
    menus: Array<{
      _id: Types.ObjectId;
      productionCode?: string;
      productionDate: string;
      site?: string;
    }>,
    ids: string[],
    session: ClientSession,
  ) {
    const first = menus[0];
    const count = await this.menuProductionModel
      .countDocuments({
        ...(first.productionCode
          ? { productionCode: first.productionCode }
          : { _id: first._id }),
        productionDate: first.productionDate,
        site: first.site,
        isDraft: { $ne: true },
      })
      .session(session);
    if (count !== ids.length)
      throw new ConflictException(
        'Process the complete Store Request batch for sites with active inventory. Refresh the list.',
      );
  }

  private buildProductionBatchKey(input: {
    productionDate: string;
    productionCode?: string;
    site?: string;
    id: string;
  }) {
    const productionCode =
      this.normalizeOptionalProductionCode(input.productionCode) ?? input.id;
    const site = this.normalizeSite(input.site) ?? '';
    return `${site}__${input.productionDate}__${productionCode}`;
  }

  private async ensureNonUniqueProductionCodeIndex() {
    try {
      const indexes = await this.menuProductionModel.collection.indexes();
      const uniqueIndex = indexes.find(
        (index) =>
          Boolean(index.unique) && this.isSingleProductionCodeIndex(index),
      );
      if (uniqueIndex?.name) {
        await this.menuProductionModel.collection.dropIndex(uniqueIndex.name);
      }

      await this.menuProductionModel.collection.createIndex(
        { productionCode: 1 },
        { name: 'productionCode_1', sparse: true },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to ensure non-unique production code index: ${message}`,
      );
    }
  }

  private isSingleProductionCodeIndex(index: {
    key?: Record<string, unknown>;
  }) {
    const entries = Object.entries(index.key ?? {});
    if (entries.length !== 1) return false;
    const [field, direction] = entries[0];
    return field === 'productionCode' && Number(direction) === 1;
  }

  private escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private normalizeName(value: string) {
    return value ? value.trim().toLowerCase() : '';
  }

  private buildStoreIngredientKey(
    productCode?: string,
    name?: string,
    unitOfMeasures?: string,
  ) {
    const code = this.normalizeName(productCode || name || '');
    const identity =
      code === 'nmp' ? `${code}__${this.normalizeName(name || '')}` : code;
    const unit = this.normalizeName(unitOfMeasures || '');
    if (!identity || !unit) return '';
    return `${identity}__${unit}`;
  }

  private buildStoreFulfillmentItemKey(
    productCode?: string,
    name?: string,
    unitOfMeasures?: string,
    vendor?: string,
    vendorSite?: string,
  ) {
    const ingredientKey = this.buildStoreIngredientKey(
      productCode,
      name,
      unitOfMeasures,
    );
    if (!ingredientKey) return '';

    return `${ingredientKey}__${this.normalizeName(vendor || '')}__${this.normalizeName(
      vendorSite || '',
    )}`;
  }

  private normalizeIngredientVendors(
    vendors?: MenuProductionIngredientVendor[],
  ): MenuProductionIngredientVendor[] {
    if (!Array.isArray(vendors)) return [];
    return vendors
      .map((vendor) => {
        const ingredientIndex = Number(vendor.ingredientIndex);
        const price = Number(vendor.price);
        const ingredientCost = Number(vendor.ingredientCost);
        const minimumQuantity = Number(vendor.minimumQuantity);
        return {
          ...(Number.isInteger(ingredientIndex) && ingredientIndex >= 0
            ? { ingredientIndex }
            : {}),
          productCode: vendor.productCode?.trim() || undefined,
          name: vendor.name?.trim() || undefined,
          unitOfMeasures: vendor.unitOfMeasures?.trim() || undefined,
          vendor: vendor.vendor?.trim() || undefined,
          site: vendor.site?.trim() || undefined,
          currency: vendor.currency?.trim() || undefined,
          ...(Number.isFinite(minimumQuantity) && minimumQuantity >= 0
            ? { minimumQuantity }
            : {}),
          ...(Number.isFinite(price) && price >= 0 ? { price } : {}),
          ...(Number.isFinite(ingredientCost) && ingredientCost >= 0
            ? { ingredientCost }
            : {}),
        };
      })
      .filter(
        (vendor) =>
          vendor.ingredientIndex !== undefined ||
          Boolean(vendor.productCode || vendor.name || vendor.vendor),
      );
  }

  private findIngredientVendor(
    vendors: MenuProductionIngredientVendor[],
    ingredientIndex: number,
    productCode?: string,
    name?: string,
    unitOfMeasures?: string,
  ) {
    const byIndex = vendors.find(
      (vendor) => vendor.ingredientIndex === ingredientIndex,
    );
    if (byIndex) return byIndex;

    const key = this.buildStoreIngredientKey(productCode, name, unitOfMeasures);
    if (!key) return undefined;
    return vendors.find(
      (vendor) =>
        this.buildStoreIngredientKey(
          vendor.productCode,
          vendor.name,
          vendor.unitOfMeasures,
        ) === key,
    );
  }

  private mapStoreFulfillmentItems(
    items: unknown,
  ): StoreFulfillmentIngredient[] {
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
      const record =
        item && typeof item === 'object'
          ? (item as Record<string, unknown>)
          : {};
      const plannedQty = Number(record.plannedQty);
      const actualQty = Number(record.actualQty);
      const storedVarianceQty = Number(record.varianceQty);
      const varianceQty =
        Number.isFinite(plannedQty) && Number.isFinite(actualQty)
          ? this.roundQuantity(actualQty - plannedQty)
          : Number.isFinite(storedVarianceQty)
            ? storedVarianceQty
            : 0;
      return {
        productCode: this.textValue(record.productCode).trim(),
        name: this.textValue(record.name).trim(),
        unitOfMeasures: this.textValue(record.unitOfMeasures).trim(),
        plannedQty: Number.isFinite(plannedQty) ? plannedQty : 0,
        actualQty: Number.isFinite(actualQty) ? actualQty : 0,
        varianceQty,
        vendor: this.textValue(record.vendor).trim() || undefined,
        vendorSite: this.textValue(record.vendorSite).trim() || undefined,
        price: Number.isFinite(Number(record.price))
          ? Number(record.price)
          : undefined,
        ingredientCost: Number.isFinite(Number(record.ingredientCost))
          ? Number(record.ingredientCost)
          : undefined,
        plannedIngredientCost: Number.isFinite(
          Number(record.plannedIngredientCost),
        )
          ? Number(record.plannedIngredientCost)
          : Number.isFinite(Number(record.ingredientCost))
            ? Number(record.ingredientCost)
            : undefined,
        actualIngredientCost: Number.isFinite(
          Number(record.actualIngredientCost),
        )
          ? Number(record.actualIngredientCost)
          : Number.isFinite(Number(record.actualPrice)) &&
              Number.isFinite(Number(record.actualQty))
            ? this.roundQuantity(
                Number(record.actualPrice) * Number(record.actualQty),
              )
            : undefined,
        plannedPrice: Number.isFinite(Number(record.plannedPrice))
          ? Number(record.plannedPrice)
          : undefined,
        actualPrice: Number.isFinite(Number(record.actualPrice))
          ? Number(record.actualPrice)
          : undefined,
        variancePrice: Number.isFinite(Number(record.variancePrice))
          ? Number(record.variancePrice)
          : undefined,
        reason: this.textValue(record.reason).trim() || undefined,
      };
    });
  }

  private async buildGroupedStoreRequestsFromMenus(
    items: Array<
      Partial<MenuProduction> & {
        _id?: unknown;
        id?: unknown;
        createdAt?: Date | string;
        createdBy?: unknown;
        storeFulfillmentItems?: unknown;
        storeFulfillmentCompletedAt?: unknown;
        storeFulfillmentNote?: unknown;
        storeCancelledAt?: unknown;
        storeCancelledBy?: unknown;
        storeCancellationReason?: unknown;
      }
    >,
    requestedSite?: string,
  ): Promise<StoreRequestGroup[]> {
    if (items.length === 0) {
      return [] as StoreRequestGroup[];
    }

    const pendingEdits = items.filter((item) => item.srQuantityEdit);
    if (pendingEdits.length) {
      for (const anchorId of new Set(
        pendingEdits.map((item) => item.srQuantityEdit!.anchorId),
      )) {
        const anchor = await this.menuProductionModel.findById(anchorId).lean();
        if (anchor?.srQuantityEdit)
          await this.finishSrQuantityEdit(anchor.srQuantityEdit);
        else
          await this.menuProductionModel.updateMany(
            {
              'srQuantityEdit.anchorId': anchorId,
              'srQuantityEdit.id': {
                $in: pendingEdits
                  .filter((item) => item.srQuantityEdit!.anchorId === anchorId)
                  .map((item) => item.srQuantityEdit!.id),
              },
            },
            { $unset: { srQuantityEdit: 1 } },
            { timestamps: false },
          );
      }
      const refreshed = await this.menuProductionModel
        .find({
          _id: { $in: items.map((item) => String(item._id ?? item.id)) },
        })
        .lean();
      return this.buildGroupedStoreRequestsFromMenus(refreshed, requestedSite);
    }

    const creatorIds = Array.from(
      new Set(
        items
          .flatMap((item) => [
            item.createdBy,
            item.lastEditedBy,
            item.submittedBy,
          ])
          .filter((value): value is string => Boolean(value)),
      ),
    );
    // Load only recipes used by these batches; legacy menus can still fall back to name.
    const recipeIds = [
      ...new Set(
        items
          .map((item) => String(item.recipeId ?? '').trim())
          .filter((id) => Types.ObjectId.isValid(id)),
      ),
    ];
    const [creatorNameById, recipes] = await Promise.all([
      creatorIds.length > 0
        ? this.users.findNamesByIds(creatorIds)
        : Promise.resolve(new Map<string, string>()),
      this.recipeModel.find({ _id: { $in: recipeIds } }).lean(),
    ]);
    const foundIds = new Set(recipes.map((recipe) => String(recipe._id)));
    const fallbackNames = [
      ...new Set(
        items
          .filter((item) => !foundIds.has(String(item.recipeId ?? '').trim()))
          .map((item) => String(item.menuName ?? '').trim())
          .filter(Boolean),
      ),
    ];
    if (fallbackNames.length) {
      const fallbackRecipes = await this.recipeModel
        .find({
          $or: fallbackNames.map((name) => ({
            name: new RegExp(`^\\s*${this.escapeRegExp(name)}\\s*$`, 'i'),
          })),
        })
        .lean();
      recipes.push(...fallbackRecipes);
    }
    const recipeById = new Map<string, RecipeDocument>();
    const recipeByName = new Map<string, RecipeDocument>();
    recipes.forEach((recipe) => {
      const recipeId = this.normalizeOptionalRecipeId(String(recipe._id ?? ''));
      if (recipeId) {
        recipeById.set(recipeId, recipe);
      }
      const key = this.normalizeName(recipe.name ?? '');
      if (!key) return;
      const existing = recipeByName.get(key);
      if (
        !existing ||
        this.normalizeRecipeVersion(recipe.version) <
          this.normalizeRecipeVersion(existing.version)
      ) {
        recipeByName.set(key, recipe);
      }
    });

    const menuRecipes = items.map((menu) => {
      const recipeId = this.normalizeOptionalRecipeId(
        String(menu.recipeId ?? ''),
      );
      const liveRecipe =
        (recipeId ? recipeById.get(recipeId) : undefined) ??
        recipeByName.get(this.normalizeName(String(menu.menuName ?? '')));
      return menu.recipeSnapshot
        ? { ...liveRecipe, ...menu.recipeSnapshot }
        : liveRecipe;
    });
    const conversionCodes = [
      ...new Set(
        menuRecipes.flatMap((recipe) =>
          (recipe?.ingredients ?? [])
            .filter(
              (ingredient) =>
                ingredient.ingredientType !== 'NMP' &&
                ingredient.productCode?.trim().toUpperCase() !== 'NMP' &&
                resolveProductionQuantity(ingredient, 1).prodQty === undefined,
            )
            .map(
              (ingredient) =>
                ingredient.productCode?.trim().toLowerCase() ?? '',
            )
            .filter(Boolean),
        ),
      ),
    ];
    const materials = conversionCodes.length
      ? await this.rawMaterials.findLookupsByNormalizedCodes(conversionCodes)
      : [];
    const materialByCode = new Map(
      materials.map((material) => [
        material.productCode.trim().toLowerCase(),
        material,
      ]),
    );

    const groups = new Map<
      string,
      {
        site?: string;
        date: string;
        productionCode?: string;
        items: StoreRequestMenu[];
        summaryMap: Map<string, StoreRequestIngredient>;
        missingRecipes: Set<string>;
        fulfillment?: StoreRequestFulfillment;
      }
    >();

    items.forEach((menu, menuIndex) => {
      const productionDate = String(menu.productionDate ?? '').trim();
      const groupKey = this.buildProductionBatchKey({
        productionDate,
        productionCode: String(menu.productionCode ?? ''),
        site: String(menu.site ?? '') || requestedSite,
        id: this.textValue(menu._id ?? menu.id),
      });
      const group = groups.get(groupKey) ?? {
        site: this.normalizeSite(String(menu.site ?? '')) ?? requestedSite,
        date: productionDate,
        productionCode: this.normalizeOptionalProductionCode(
          String(menu.productionCode ?? ''),
        ),
        items: [],
        summaryMap: new Map<string, StoreRequestIngredient>(),
        missingRecipes: new Set<string>(),
      };

      const menuRecipeId = this.normalizeOptionalRecipeId(
        String(menu.recipeId ?? ''),
      );
      const recipe = menuRecipes[menuIndex];
      // Legacy MPRs may have no recipe snapshot. Their prices must still come
      // from the submitted MPR, never from a recipe changed by Sync Cost.
      const hasRecipeSnapshot = Boolean(menu.recipeSnapshot);
      let ingredients: StoreRequestIngredient[] = [];
      let missingRecipe = false;
      let portionSize = 1;
      const storedEstimatedCost = Number(menu.estimatedTotalCost);
      const storedEstimatedCostPerPax = Number(menu.estimatedCostPerPax);
      let estimatedCost: number | undefined =
        Number.isFinite(storedEstimatedCost) && storedEstimatedCost >= 0
          ? storedEstimatedCost
          : Number.isFinite(Number(menu.cost)) && Number(menu.cost) >= 0
            ? Number(menu.cost)
            : undefined;
      let estimatedCostPerPax: number | undefined =
        Number.isFinite(storedEstimatedCostPerPax) &&
        storedEstimatedCostPerPax >= 0
          ? storedEstimatedCostPerPax
          : undefined;
      const submittedById = String(menu.submittedBy ?? '').trim();
      const submittedByName = submittedById
        ? (creatorNameById.get(submittedById) ?? submittedById)
        : undefined;
      const resolvedRecipeId =
        menuRecipeId ??
        (recipe
          ? this.normalizeOptionalRecipeId(String(recipe._id ?? ''))
          : undefined);
      const resolvedRecipeCode =
        this.normalizeOptionalRecipeCode(String(menu.recipeCode ?? '')) ??
        this.normalizeOptionalRecipeCode(recipe?.recipeCode);
      const resolvedRecipeVersion = this.normalizeRecipeVersion(
        menu.recipeVersion ?? (menuRecipeId ? recipe?.version : undefined),
      );

      if (!recipe) {
        missingRecipe = true;
        if (menu.menuName) {
          group.missingRecipes.add(String(menu.menuName));
        }
      } else {
        portionSize = Number(recipe.portionSize) || 1;
        if (portionSize <= 0) portionSize = 1;
        const multiplier = Number(menu.portion) / portionSize;
        let estimatedCostTotal = 0;
        let hasEstimatedCost = false;
        const ingredientVendors = this.normalizeIngredientVendors(
          menu.ingredientVendors,
        );

        ingredients = (recipe.ingredients ?? []).map((ingredient, index) => {
          const productCode = ingredient.productCode?.trim() ?? '';
          const name = ingredient.name?.trim() ?? '';
          const unitOfMeasures = ingredient.unitOfMeasures?.trim() ?? '';
          const baseQty = Number(ingredient.qty);
          const qty = this.roundQuantity(
            menu.srQuantityOverrides?.[String(index)] ??
              (Number.isFinite(baseQty) ? baseQty : 0) * multiplier,
          );
          const production = resolveProductionQuantity(
            ingredient,
            multiplier,
            ingredient.ingredientType !== 'NMP' &&
              productCode.toUpperCase() !== 'NMP'
              ? materialByCode.get(productCode.toLowerCase())
              : undefined,
            menu.srQuantityOverrides?.[String(index)],
          );
          const prodQty =
            production.prodQty === undefined
              ? undefined
              : this.roundQuantity(production.prodQty);
          const prodUomCode = production.prodUomCode;
          const selectedVendor = this.findIngredientVendor(
            ingredientVendors,
            index,
            productCode,
            name,
            unitOfMeasures,
          );
          const priceUom = Number(ingredient.priceUom);
          const foodCost = Number(ingredient.foodCost);
          const vendorPrice = Number(selectedVendor?.price);
          const unitPrice = Number.isFinite(vendorPrice)
            ? vendorPrice
            : hasRecipeSnapshot && Number.isFinite(priceUom)
              ? priceUom
              : hasRecipeSnapshot &&
                  Number.isFinite(foodCost) &&
                  Number.isFinite(baseQty) &&
                  baseQty > 0
                ? foodCost / baseQty
                : undefined;
          const storedIngredientCost = Number(selectedVendor?.ingredientCost);
          const ingredientCost =
            menu.srQuantityOverrides?.[String(index)] === undefined &&
            Number.isFinite(storedIngredientCost) &&
            storedIngredientCost >= 0
              ? storedIngredientCost
              : hasRecipeSnapshot && unitPrice !== undefined
                ? qty * unitPrice
                : undefined;
          if (ingredientCost !== undefined) {
            estimatedCostTotal += ingredientCost ?? 0;
            hasEstimatedCost = true;
          }
          const normalizedKey = this.buildStoreFulfillmentItemKey(
            productCode,
            name,
            unitOfMeasures,
            selectedVendor?.vendor,
            selectedVendor?.site,
          );
          // Recipe ingredients are already site-scoped. Aggregate IT rows by
          // product/UOM/vendor only; vendorSite must not split equal vendors.
          // Older IT recipes may not have ingredientType, so infer it from the
          // IT product-code prefix. NMP ingredients must remain separate.
          const isNmpProductCode = productCode.toUpperCase() === 'NMP';
          const isItIngredient =
            ingredient.ingredientType === 'IT' ||
            (!ingredient.ingredientType &&
              productCode.toUpperCase().startsWith('IT'));
          const summaryIngredientKey = this.buildStoreIngredientKey(
            productCode,
            name,
            unitOfMeasures,
          );
          const summaryKey =
            isItIngredient && !isNmpProductCode
              ? `${summaryIngredientKey}__${this.normalizeName(
                  selectedVendor?.vendor || '',
                )}`
              : `nmp__${group.summaryMap.size}__${normalizedKey}`;
          const existing = group.summaryMap.get(summaryKey);
          if (existing) {
            existing.qty += qty;
            if (
              existing.prodQty != null &&
              prodQty != null &&
              prodUomCode &&
              existing.prodUomCode === prodUomCode
            ) {
              existing.prodQty = this.roundQuantity(existing.prodQty + prodQty);
            } else {
              existing.prodQty = undefined;
              existing.prodUomCode = undefined;
            }
            if (ingredientCost !== undefined) {
              existing.ingredientCost =
                (existing.ingredientCost ?? 0) + ingredientCost;
              existing.plannedIngredientCost =
                (existing.plannedIngredientCost ?? 0) + ingredientCost;
            }
            if (existing.vendor !== selectedVendor?.vendor) {
              existing.vendor = existing.vendor
                ? 'Multiple'
                : selectedVendor?.vendor;
            }
            if (existing.vendorSite !== selectedVendor?.site) {
              existing.vendorSite = undefined;
            }
            if (existing.price !== unitPrice) {
              existing.price = undefined;
            }
          } else {
            group.summaryMap.set(summaryKey, {
              ingredientType: isItIngredient ? 'IT' : ingredient.ingredientType,
              productCode,
              name,
              unitOfMeasures,
              qty,
              prodQty: prodUomCode ? prodQty : undefined,
              prodUomCode: prodQty != null ? prodUomCode : undefined,
              vendor: selectedVendor?.vendor,
              vendorSite: selectedVendor?.site,
              price: unitPrice,
              ingredientCost,
              plannedIngredientCost: ingredientCost,
            });
          }

          return {
            editSources: [
              {
                menuId: String(menu._id),
                ingredientIndex: index,
                qty,
                originalQty: this.roundQuantity(
                  (Number.isFinite(baseQty) ? baseQty : 0) * multiplier,
                ),
                version: (menu as unknown as { updatedAt?: Date }).updatedAt
                  ? new Date(
                      (menu as unknown as { updatedAt: Date }).updatedAt,
                    ).toISOString()
                  : '',
                pending: menu.approvalStatus === 'pending',
              },
            ],
            ingredientType: isItIngredient ? 'IT' : ingredient.ingredientType,
            productCode,
            name,
            unitOfMeasures,
            qty,
            prodQty,
            prodUomCode,
            vendor: selectedVendor?.vendor,
            vendorSite: selectedVendor?.site,
            price: unitPrice,
            ingredientCost,
            plannedIngredientCost: ingredientCost,
          };
        });
        estimatedCost = menu.srQuantityOverrides
          ? estimatedCostTotal
          : (estimatedCost ??
            (hasEstimatedCost ? estimatedCostTotal : undefined));
        estimatedCostPerPax =
          !menu.srQuantityOverrides &&
          Number.isFinite(storedEstimatedCostPerPax) &&
          storedEstimatedCostPerPax >= 0
            ? storedEstimatedCostPerPax
            : estimatedCost !== undefined && Number(menu.portion) > 0
              ? estimatedCost / Number(menu.portion)
              : undefined;
      }

      const fulfilledAtValue = menu.storeFulfillmentCompletedAt;
      const fulfilledAt =
        fulfilledAtValue instanceof Date
          ? fulfilledAtValue.toISOString()
          : fulfilledAtValue
            ? new Date(String(fulfilledAtValue)).toISOString()
            : undefined;
      const fulfillmentItems = this.mapStoreFulfillmentItems(
        menu.storeFulfillmentItems,
      );
      const fulfillmentNote =
        String(menu.storeFulfillmentNote ?? '').trim() || undefined;
      const fulfilledBy = String(menu.fulfilledBy ?? '').trim() || undefined;
      const cancelledAtValue = menu.storeCancelledAt;
      const cancelledAt =
        cancelledAtValue instanceof Date
          ? cancelledAtValue.toISOString()
          : cancelledAtValue
            ? new Date(String(cancelledAtValue)).toISOString()
            : undefined;
      const cancelledBy =
        String(menu.storeCancelledBy ?? '').trim() || undefined;
      const cancellationReason =
        String(menu.storeCancellationReason ?? '').trim() || undefined;
      const reviewedBy = String(menu.reviewedBy ?? '').trim() || undefined;

      if (
        !group.fulfillment &&
        (menu.storeRequestStatus === 'cancelled'
          ? cancelledAt || cancellationReason || cancelledBy
          : fulfillmentItems.length > 0 ||
            fulfilledAt ||
            fulfillmentNote ||
            fulfilledBy)
      ) {
        group.fulfillment = {
          status:
            menu.storeRequestStatus === 'cancelled' ? 'cancelled' : 'fulfilled',
          completedBy:
            menu.storeRequestStatus === 'cancelled' ? cancelledBy : fulfilledBy,
          completedAt:
            menu.storeRequestStatus === 'cancelled' ? cancelledAt : fulfilledAt,
          note:
            menu.storeRequestStatus === 'cancelled'
              ? cancellationReason
              : fulfillmentNote,
          items:
            menu.storeRequestStatus === 'cancelled' ? [] : fulfillmentItems,
        };
      }

      group.items.push({
        id: this.textValue(menu._id ?? menu.id),
        ...(menu.costCalculationVersion === 2
          ? { costCalculationVersion: 2 }
          : {}),
        site: this.normalizeSite(String(menu.site ?? '')) ?? group.site,
        productionCode: this.normalizeOptionalProductionCode(
          String(menu.productionCode ?? ''),
        ),
        createdByName:
          creatorNameById.get(menu.createdBy ?? '') ?? menu.createdBy,
        lastEditedByName:
          creatorNameById.get(menu.lastEditedBy ?? '') ?? menu.lastEditedBy,
        lastEditedAt: menu.lastEditedAt,
        submittedByName,
        reviewedBy,
        submittedAt: menu.submittedAt
          ? new Date(String(menu.submittedAt)).toISOString()
          : menu.createdAt
            ? new Date(String(menu.createdAt)).toISOString()
            : undefined,
        approvedAt: menu.approvedAt
          ? new Date(String(menu.approvedAt)).toISOString()
          : undefined,
        recipeId: resolvedRecipeId,
        recipeCode: resolvedRecipeCode,
        recipeVersion: resolvedRecipeVersion,
        menuName: String(menu.menuName ?? ''),
        clientId: String(menu.clientId ?? '').trim() || undefined,
        clientName: String(menu.clientName ?? '').trim() || undefined,
        category: String(menu.category ?? ''),
        group: String(menu.group ?? '').trim() || undefined,
        portion: Number(menu.portion ?? 0),
        cost: Number.isFinite(Number(menu.cost))
          ? Number(menu.cost)
          : undefined,
        estimatedCost,
        estimatedCostPerPax,
        sellingPricePerPax: Number.isFinite(Number(menu.sellingPricePerPax))
          ? Number(menu.sellingPricePerPax)
          : undefined,
        sellingQuantity: Number.isFinite(Number(menu.sellingQuantity))
          ? Number(menu.sellingQuantity)
          : undefined,
        salesInputBy: String(menu.salesInputBy ?? '').trim() || undefined,
        salesApprovalStatus: this.isSalesApproved(menu)
          ? 'approved'
          : (menu.salesApprovalStatus ?? 'pending'),
        salesApprovedBy: menu.salesApprovedBy,
        salesRejectionReason:
          String(menu.salesRejectionReason ?? '').trim() || undefined,
        salesRejectedBy: String(menu.salesRejectedBy ?? '').trim() || undefined,
        salesRejectedAt: menu.salesRejectedAt
          ? new Date(String(menu.salesRejectedAt)).toISOString()
          : undefined,
        estimatedRevenue: Number.isFinite(Number(menu.estimatedRevenue))
          ? Number(menu.estimatedRevenue)
          : undefined,
        groupSales: menu.groupSales,
        productionDate,
        approvalStatus: menu.approvalStatus ?? 'pending',
        financeApprovalRequired: menu.financeApprovalRequired ?? false,
        financeCostStatus: menu.financeCostStatus,
        financeSalesStatus: menu.financeSalesStatus,
        financeCostReviewedBy: menu.financeCostReviewedBy,
        financeSalesReviewedBy: menu.financeSalesReviewedBy,
        financeReviewReason: menu.financeReviewReason,
        rejectionReason: String(menu.rejectionReason ?? '').trim() || undefined,
        storeRequestStatus: menu.storeRequestStatus ?? 'not-requested',
        portionSize,
        ingredients,
        missingRecipe,
        fulfilledBy,
        fulfilledAt,
        cancelledBy,
        cancelledAt,
        cancellationReason,
      });

      groups.set(groupKey, group);
    });

    const siteCodes = Array.from(
      new Set(
        Array.from(groups.values(), (group) => group.site ?? '').filter(
          Boolean,
        ),
      ),
    );
    const siteSummaries = await this.sites?.findSummariesByCodes(siteCodes);

    return Array.from(groups.values())
      .map((group) => ({
        site: group.site,
        siteName: siteSummaries?.get(group.site ?? '')?.name,
        date: group.date,
        productionCode: group.productionCode,
        items: group.items,
        summary: Array.from(group.summaryMap.values()),
        missingRecipes: Array.from(group.missingRecipes.values()),
        fulfillment: group.fulfillment,
      }))
      .sort((a, b) => {
        const byDate = a.date.localeCompare(b.date);
        if (byDate !== 0) return byDate;
        return (a.productionCode ?? '').localeCompare(b.productionCode ?? '');
      });
  }

  private formatMenuProductionCode(sequence: number): string {
    const safeNumber = Number.isFinite(sequence) && sequence > 0 ? sequence : 1;
    return `${MENU_PRODUCTION_CODE_PREFIX}${String(
      Math.floor(safeNumber),
    ).padStart(MENU_PRODUCTION_CODE_MIN_DIGITS, '0')}`;
  }

  private async reserveMenuProductionCodeRange(count: number): Promise<{
    start: number;
    end: number;
  }> {
    if (!Number.isInteger(count) || count < 1) {
      throw new BadRequestException(
        'Menu production code range count must be >= 1.',
      );
    }

    const counter = await this.menuProductionCodeCounterModel.findOneAndUpdate(
      { key: MENU_PRODUCTION_CODE_COUNTER_KEY },
      {
        $inc: { seq: count },
        $setOnInsert: { key: MENU_PRODUCTION_CODE_COUNTER_KEY },
      },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
    );

    if (!counter) {
      throw new BadRequestException(
        'Failed to reserve menu production code range.',
      );
    }

    const end = Number(counter.seq);
    const start = end - count + 1;
    return { start, end };
  }

  private async allocateMenuProductionCodes(count: number): Promise<string[]> {
    if (!count) return [];
    const { start } = await this.reserveMenuProductionCodeRange(count);
    return Array.from({ length: count }, (_, index) =>
      this.formatMenuProductionCode(start + index),
    );
  }

  private async nextMenuProductionCode(): Promise<string> {
    const codes = await this.allocateMenuProductionCodes(1);
    return codes[0];
  }

  private async backfillMissingMenuProductionCodes(): Promise<void> {
    const missingMenus = await this.menuProductionModel
      .find({
        $or: [
          { productionCode: { $exists: false } },
          { productionCode: '' },
          { productionCode: null },
        ],
      })
      .select({ _id: 1 })
      .sort({ createdAt: 1, _id: 1 })
      .lean();

    if (missingMenus.length === 0) return;

    const codes = await this.allocateMenuProductionCodes(missingMenus.length);
    await this.menuProductionModel.bulkWrite(
      missingMenus.map((item, index) => ({
        updateOne: {
          filter: {
            _id: item._id,
            $or: [
              { productionCode: { $exists: false } },
              { productionCode: '' },
              { productionCode: null },
            ],
          },
          update: { $set: { productionCode: codes[index] } },
        },
      })),
      { ordered: false },
    );
  }

  private normalizeSite(site?: string) {
    const trimmed = site?.trim();
    return trimmed ? trimmed : undefined;
  }

  private requireSite(site?: string) {
    const normalizedSite = this.normalizeSite(site);
    if (!normalizedSite) {
      throw new BadRequestException('Menu production requires a site.');
    }
    return normalizedSite;
  }

  private buildProductionDateFilter(query: ListMenuProductionsQueryDto) {
    const exactDate = query.productionDate?.trim();
    if (exactDate) return exactDate;

    const startDate = query.startDate?.trim();
    const endDate = query.endDate?.trim();
    if (!startDate && !endDate) return undefined;

    const range: Record<string, string> = {};
    if (startDate) range.$gte = startDate;
    if (endDate) range.$lte = endDate;
    return range;
  }

  private buildSiteFilter(site?: string) {
    if (!site) return {};
    return { site };
  }

  private buildUnitManagerFilter(unitManagerId?: string) {
    const normalizedUnitManagerId = this.normalizeOptionalUserId(unitManagerId);
    if (!normalizedUnitManagerId) return {};
    return {
      $or: [
        { unitManagerId: normalizedUnitManagerId },
        { unitManagerId: { $exists: false } },
        { unitManagerId: '' },
        { unitManagerId: null },
      ],
    };
  }

  private withSiteFilter(filter: Record<string, unknown>, site?: string) {
    const siteFilter = this.buildSiteFilter(site);
    if (!Object.keys(siteFilter).length) return filter;
    if ('$or' in siteFilter) {
      return { $and: [filter, siteFilter] };
    }
    return { ...filter, ...siteFilter };
  }

  private withUnitManagerFilter(
    filter: Record<string, unknown>,
    unitManagerId?: string,
  ) {
    const unitManagerFilter = this.buildUnitManagerFilter(unitManagerId);
    if (!Object.keys(unitManagerFilter).length) return filter;
    return { $and: [filter, unitManagerFilter] };
  }
}
