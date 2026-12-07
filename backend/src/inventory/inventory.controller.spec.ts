import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AppRole } from '../auth/roles.constants';
import type { AuthenticatedRequest } from '../auth/types/authenticated-request.type';
import { InventoryController } from './inventory.controller';
import { InventoryDashboardQueryDto, InventoryQueryDto } from './inventory.dto';
import type { InventoryService } from './inventory.service';

describe('Inventory authorization', () => {
  const request = (role: AppRole, site?: string) =>
    ({
      user: {
        sub: 'user',
        name: 'User',
        email: 'user@example.test',
        roles: [role],
        site,
      },
    }) as AuthenticatedRequest;

  it('forces storekeepers to their own site even when another site is requested', async () => {
    const inventory = {
      resolveSite: jest.fn((site: string) => Promise.resolve(site)),
      status: jest.fn(),
    };
    const controller = new InventoryController(
      inventory as unknown as InventoryService,
    );
    await controller.status(request(AppRole.Storekeeper, 'S001'), {
      ...new InventoryQueryDto(),
      site: 'S002',
    });
    expect(inventory.resolveSite).toHaveBeenCalledWith('S001');
    expect(inventory.status).toHaveBeenCalledWith('S001');
  });

  it('requires a site assignment for storekeepers', async () => {
    const controller = new InventoryController({} as InventoryService);
    await expect(
      controller.status(request(AppRole.Storekeeper), new InventoryQueryDto()),
    ).rejects.toThrow('User site is required');
  });

  it.each([
    [AppRole.Storekeeper, 'S001', 'S001'],
    [AppRole.Superadmin, undefined, 'S002'],
  ])('scopes PO history for %s', async (role, assignedSite, expectedSite) => {
    const inventory = {
      resolveSite: jest.fn((site: string) => Promise.resolve(site)),
      purchaseOrderHistory: jest.fn(),
    };
    const controller = new InventoryController(
      inventory as unknown as InventoryService,
    );
    const query = { ...new InventoryQueryDto(), site: 'S002', search: 'PO/1' };
    await controller.purchaseOrders(request(role, assignedSite), query);
    expect(inventory.purchaseOrderHistory).toHaveBeenCalledWith(
      expectedSite,
      query,
    );
  });

  it('uses the assigned site for a unit manager dashboard', async () => {
    const inventory = {
      resolveSite: jest.fn((site: string) => Promise.resolve(site)),
      dashboardStock: jest.fn(),
    };
    const controller = new InventoryController(
      inventory as unknown as InventoryService,
    );
    await controller.dashboard(request(AppRole.UnitManager, 'S001'), {
      ...new InventoryDashboardQueryDto(),
      site: 'S002',
    });
    expect(inventory.dashboardStock).toHaveBeenCalledWith('S001');
  });

  it.each([undefined, 'S002'])(
    'limits a storekeeper dashboard to its assigned site with site=%s',
    async (site) => {
      const inventory = {
        resolveSite: jest.fn((code: string) => Promise.resolve(code)),
        dashboardStock: jest.fn(),
        dashboardTrend: jest.fn(),
        dashboardHistory: jest.fn(),
      };
      const controller = new InventoryController(
        inventory as unknown as InventoryService,
      );
      const req = request(AppRole.Storekeeper, 'S001');
      const query = { ...new InventoryDashboardQueryDto(), site };
      await controller.dashboard(req, query);
      await controller.dashboardTrend(req, query);
      await controller.dashboardHistory(req, query);
      expect(inventory.dashboardStock).toHaveBeenCalledWith('S001');
      expect(inventory.dashboardTrend).toHaveBeenCalledWith('S001', query);
      expect(inventory.dashboardHistory).toHaveBeenCalledWith('S001', query);
    },
  );

  it('uses all sites for a superadmin dashboard without a site parameter', async () => {
    const inventory = {
      resolveSite: jest.fn(),
      dashboardStock: jest.fn(),
      dashboardTrend: jest.fn(),
      dashboardHistory: jest.fn(),
    };
    const controller = new InventoryController(
      inventory as unknown as InventoryService,
    );
    const req = request(AppRole.Superadmin);
    const query = new InventoryDashboardQueryDto();
    await controller.dashboard(req, query);
    await controller.dashboardTrend(req, query);
    await controller.dashboardHistory(req, query);
    expect(inventory.resolveSite).not.toHaveBeenCalled();
    expect(inventory.dashboardStock).toHaveBeenCalledWith(undefined);
    expect(inventory.dashboardTrend).toHaveBeenCalledWith(undefined, query);
    expect(inventory.dashboardHistory).toHaveBeenCalledWith(undefined, query);
  });

  it('allows superadmin site selection and restricts reversal to superadmin', async () => {
    const inventory = {
      resolveSite: jest.fn((site: string) => Promise.resolve(site)),
      status: jest.fn(),
    };
    const controller = new InventoryController(
      inventory as unknown as InventoryService,
    );
    await controller.status(request(AppRole.Superadmin), {
      ...new InventoryQueryDto(),
      site: 'S002',
    });
    expect(inventory.resolveSite).toHaveBeenCalledWith('S002');
    const guard = new RolesGuard(new Reflector());
    const context = (role: AppRole, handler: string) =>
      ({
        getHandler: () =>
          Object.getOwnPropertyDescriptor(
            InventoryController.prototype,
            handler,
          )?.value as unknown,
        getClass: () => InventoryController,
        switchToHttp: () => ({ getRequest: () => request(role, 'S001') }),
      }) as ExecutionContext;
    expect(
      guard.canActivate(context(AppRole.Storekeeper, 'reverseReceipt')),
    ).toBe(false);
    expect(
      guard.canActivate(context(AppRole.Superadmin, 'reverseReceipt')),
    ).toBe(true);
    expect(guard.canActivate(context(AppRole.Storekeeper, 'editReceipt'))).toBe(
      false,
    );
    expect(guard.canActivate(context(AppRole.Superadmin, 'editReceipt'))).toBe(
      true,
    );
    expect(guard.canActivate(context(AppRole.Chef, 'createReceipt'))).toBe(
      false,
    );
    expect(
      guard.canActivate(context(AppRole.Storekeeper, 'createReceipt')),
    ).toBe(true);
    for (const handler of ['dashboard', 'dashboardTrend', 'dashboardHistory']) {
      expect(guard.canActivate(context(AppRole.UnitManager, handler))).toBe(
        true,
      );
      expect(guard.canActivate(context(AppRole.Chef, handler))).toBe(false);
    }
    expect(
      guard.canActivate(context(AppRole.UnitManager, 'createReceipt')),
    ).toBe(false);
    expect(
      guard.canActivate(context(AppRole.Storekeeper, 'purchaseOrders')),
    ).toBe(true);
    expect(
      guard.canActivate(context(AppRole.Superadmin, 'purchaseOrders')),
    ).toBe(true);
    expect(
      guard.canActivate(context(AppRole.UnitManager, 'purchaseOrders')),
    ).toBe(false);
  });
});
