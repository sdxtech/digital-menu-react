import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { TurnstileService } from '../turnstile.service';

@Injectable()
export class ExportCaptchaGuard implements CanActivate {
  constructor(private readonly turnstile: TurnstileService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    await this.turnstile.verify(request.get('X-Turnstile-Token'), 'export');
    return true;
  }
}
