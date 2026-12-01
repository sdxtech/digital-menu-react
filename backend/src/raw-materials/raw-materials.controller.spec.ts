import { ForbiddenException } from '@nestjs/common';
import { AppRole } from '../auth/roles.constants';
import { RawMaterialsController } from './raw-materials.controller';

describe('RawMaterialsController site scope', () => {
  const makeController = () => {
    const rawMaterials = {
      findAll: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      findVendorPrices: jest.fn().mockResolvedValue([]),
    };
    const controller = new RawMaterialsController(
      rawMaterials as never,
      {} as never,
    );

    return { controller, rawMaterials };
  };

  const chefRequest = {
    user: {
      sub: 'chef-1',
      name: 'Site Chef',
      email: 'chef@example.com',
      roles: [AppRole.Chef],
      site: 'SITE-001',
    },
  };

  const superadminRequest = {
    user: {
      sub: 'superadmin-1',
      name: 'Superadmin',
      email: 'superadmin@example.com',
      roles: [AppRole.Superadmin],
    },
  };

  const corporateChefRequest = {
    user: {
      sub: 'corporate-chef-1',
      name: 'Corporate Chef',
      email: 'corporate-chef@example.com',
      roles: [AppRole.CorporateChef],
      site: 'SITE-001',
      sites: ['SITE-001', 'SITE-002'],
    },
  };

  it('uses corporate references through the owner site and allows operational recipe review', async () => {
    const { controller, rawMaterials } = makeController();
    const request = {
      user: {
        ...corporateChefRequest.user,
        corporateSite: true,
        approvalSites: ['SITE-003'],
      },
    };
    await controller.list({}, request as never);
    expect(rawMaterials.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ site: 'SITE-001' }),
    );
    await controller.listVendorPrices(request as never, 'IT001', 'SITE-003');
    expect(rawMaterials.findVendorPrices).toHaveBeenCalledWith(
      expect.objectContaining({ site: 'SITE-003' }),
    );
    expect(() =>
      controller.listVendorPrices(request as never, 'IT001', 'SITE-999'),
    ).toThrow(ForbiddenException);
  });

  it('forces raw material lists to the authenticated user site', async () => {
    const { controller, rawMaterials } = makeController();

    await controller.list(
      { page: 2, limit: 30, search: 'rice', site: 'OTHER-SITE' },
      chefRequest as never,
    );

    expect(rawMaterials.findAll).toHaveBeenCalledWith({
      page: 2,
      limit: 30,
      search: 'rice',
      site: 'SITE-001',
    });
  });

  it('allows shared catalogue searches while keeping price requests at the authenticated site', async () => {
    const { controller, rawMaterials } = makeController();
    await controller.list(
      {
        catalog: 'true',
        site: 'OTHER-SITE',
        search: 'red*big',
        searchMode: 'name-wildcard',
      },
      chefRequest as never,
    );
    expect(rawMaterials.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        catalog: true,
        site: 'SITE-001',
        search: 'red*big',
        searchMode: 'name-wildcard',
      }),
    );
    await controller.listVendorPrices(
      chefRequest as never,
      'IT002_N',
      'OTHER-SITE',
      undefined,
      'true',
    );
    expect(rawMaterials.findVendorPrices).toHaveBeenCalledWith({
      productCode: 'IT002_N',
      site: 'SITE-001',
      vendor: undefined,
      ownSiteOnly: true,
    });
  });

  it('uses reference prices for corporate chef catalogue searches', async () => {
    const { controller, rawMaterials } = makeController();
    await controller.list(
      { catalog: 'true', site: 'SITE-001' },
      corporateChefRequest as never,
    );
    expect(rawMaterials.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        catalog: true,
        site: 'SITE-001',
        useReferencePrices: true,
      }),
    );
  });

  it('forces vendor prices to the authenticated user site', async () => {
    const { controller, rawMaterials } = makeController();

    await controller.listVendorPrices(
      chefRequest as never,
      'IT00001',
      'OTHER-SITE',
      'Vendor A',
    );

    expect(rawMaterials.findVendorPrices).toHaveBeenCalledWith({
      productCode: 'IT00001',
      site: 'SITE-001',
      vendor: 'Vendor A',
    });
  });

  it('allows superadmin to request a selected site', async () => {
    const { controller, rawMaterials } = makeController();

    await controller.list(
      { page: 1, limit: 20, site: 'SITE-002' },
      superadminRequest as never,
    );

    expect(rawMaterials.findAll).toHaveBeenCalledWith({
      page: 1,
      limit: 20,
      search: undefined,
      site: 'SITE-002',
    });
  });

  it('scopes corporate chef raw material lists to the selected assigned site', async () => {
    const { controller, rawMaterials } = makeController();

    await controller.list(
      { page: 1, limit: 20, search: 'chicken', site: 'SITE-001' },
      corporateChefRequest as never,
    );

    expect(rawMaterials.findAll).toHaveBeenCalledWith({
      page: 1,
      limit: 20,
      search: 'chicken',
      site: 'SITE-001',
    });
  });

  it('scopes corporate chef vendor prices to the selected assigned site', async () => {
    const { controller, rawMaterials } = makeController();

    await controller.listVendorPrices(
      corporateChefRequest as never,
      'IT00001',
      'SITE-001',
      'Vendor A',
    );

    expect(rawMaterials.findVendorPrices).toHaveBeenCalledWith({
      productCode: 'IT00001',
      site: 'SITE-001',
      vendor: 'Vendor A',
    });
  });

  it('rejects a corporate chef site outside their assignments', () => {
    const { controller } = makeController();

    expect(() =>
      controller.list(
        { page: 1, limit: 20, site: 'OTHER-SITE' },
        corporateChefRequest as never,
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects non-superadmin users without a site', () => {
    const { controller } = makeController();
    const requestWithoutSite = {
      ...chefRequest,
      user: { ...chefRequest.user, site: undefined },
    };

    expect(() =>
      controller.list({ page: 1, limit: 20 }, requestWithoutSite as never),
    ).toThrow(ForbiddenException);
  });
});
