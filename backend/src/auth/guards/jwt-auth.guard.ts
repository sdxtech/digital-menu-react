import { type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { EulaService } from '../../eula/eula.service';
import { ALLOW_PENDING_EULA } from '../decorators/allow-pending-eula.decorator';
import type { AuthenticatedRequest } from '../types/authenticated-request.type';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly eula: EulaService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!(await super.canActivate(context))) return false;
    const allowed = this.reflector.getAllAndOverride<boolean>(
      ALLOW_PENDING_EULA,
      [context.getHandler(), context.getClass()],
    );
    if (!allowed) {
      const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
      await this.eula.requireAcceptance(request.user.sub);
    }
    return true;
  }
}
