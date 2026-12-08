import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Response } from 'express';

@Catch(HttpException)
export class OtpRateLimitFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const body = exception.getResponse();
    if (
      exception.getStatus() === 429 &&
      typeof body === 'object' &&
      'retryAfter' in body
    ) {
      response.setHeader('Retry-After', String(body.retryAfter));
    }
    response
      .status(exception.getStatus())
      .json(typeof body === 'string' ? { message: body } : body);
  }
}
