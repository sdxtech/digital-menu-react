import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ExecutionContext } from '@nestjs/common';
import { ExportCaptchaGuard } from './export-captcha.guard';
import { ExportsController } from '../../exports/exports.controller';
import { AuditController } from '../../audit/audit.controller';
import { SuperadminController } from '../../superadmin/superadmin.controller';

describe('Export CAPTCHA protection', () => {
  it.each([
    [ExportsController.prototype, 'verifyExport'],
    [ExportsController.prototype, 'exportRecipes'],
    [ExportsController.prototype, 'recipeDownload'],
    [ExportsController.prototype, 'exportProducts'],
    [AuditController.prototype, 'export'],
    [SuperadminController.prototype, 'exportStoreRequests'],
  ])('requires CAPTCHA on %p.%s', (prototype, name) => {
    const handler = Object.getOwnPropertyDescriptor(prototype as object, name)
      ?.value as object;
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
      ExportCaptchaGuard,
    );
  });

  it('verifies the export action and propagates rejection', async () => {
    const verify = jest.fn().mockRejectedValue(new Error('rejected'));
    const guard = new ExportCaptchaGuard({ verify } as never);
    const get = jest.fn().mockReturnValue('captcha');
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ get }) }),
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).rejects.toThrow('rejected');
    expect(get).toHaveBeenCalledWith('X-Turnstile-Token');
    expect(verify).toHaveBeenCalledWith('captcha', 'export');
  });
});
