import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.constants';

@Injectable()
export class TurnstileService {
  constructor(
    private readonly config: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async verify(token: unknown, action: 'login' | 'export') {
    const provider =
      this.config.get<string>('CAPTCHA_PROVIDER')?.trim() || 'turnstile';
    if (!['turnstile', 'recaptcha'].includes(provider)) {
      throw new ServiceUnavailableException({
        code: 'CAPTCHA_UNAVAILABLE',
        message: 'Security verification provider is not configured correctly.',
      });
    }
    const google = provider === 'recaptcha';
    if (
      typeof token !== 'string' ||
      !token ||
      token.length > (google ? 16384 : 2048)
    ) {
      throw new BadRequestException('Complete the security verification.');
    }
    const secret = this.config.get<string>(
      google ? 'RECAPTCHA_SECRET_KEY' : 'TURNSTILE_SECRET_KEY',
    );
    const hostnames = (
      this.config.get<string>(
        google ? 'RECAPTCHA_ALLOWED_HOSTNAMES' : 'TURNSTILE_ALLOWED_HOSTNAMES',
      ) ?? ''
    )
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!secret || !hostnames.length)
      throw new ServiceUnavailableException({
        code: 'CAPTCHA_UNAVAILABLE',
        message: 'Security verification is unavailable.',
      });
    let result: {
      success?: boolean;
      hostname?: string;
      action?: string;
      'error-codes'?: string[];
    };
    try {
      const digest = createHash('sha256').update(token).digest('hex');
      const claimed = await this.redis.set(
        `${provider}:${digest}`,
        'used',
        'EX',
        google ? 120 : 300,
        'NX',
      );
      if (!claimed)
        throw new BadRequestException(
          'Security verification expired. Please try again.',
        );
      const response = await fetch(
        google
          ? 'https://www.google.com/recaptcha/api/siteverify'
          : 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ secret, response: token }).toString(),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!response.ok) throw new Error('Verification unavailable');
      result = (await response.json()) as typeof result;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException({
        code: 'CAPTCHA_UNAVAILABLE',
        message: 'Security verification failed. Please try again.',
      });
    }
    if (!result?.success) {
      if (
        result?.['error-codes']?.some((code) =>
          ['missing-input-secret', 'invalid-input-secret'].includes(code),
        )
      ) {
        throw new ServiceUnavailableException({
          code: 'CAPTCHA_UNAVAILABLE',
          message: `Security verification is unavailable. Check the backend ${google ? 'reCAPTCHA' : 'Turnstile'} secret key configuration.`,
        });
      }
      throw new BadRequestException(
        `Security verification was rejected by ${google ? 'reCAPTCHA' : 'Turnstile'}. Please try again.`,
      );
    }
    if (!hostnames.includes(result.hostname ?? '')) {
      throw new BadRequestException(
        'Security verification hostname is not allowed by the backend configuration.',
      );
    }
    if (!google && result.action !== action) {
      throw new BadRequestException(
        'Security verification action does not match. Reload the page and try again.',
      );
    }
  }
}
