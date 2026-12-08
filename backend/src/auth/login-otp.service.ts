import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
  HttpException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, randomInt, randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.constants';
import { MailService } from '../mail/mail.service';
import { buildLoginOtpEmail } from './login-otp-email';

const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function nextJakartaMidnight(now: number) {
  return (
    (Math.floor((now + JAKARTA_OFFSET_MS) / DAY_MS) + 1) * DAY_MS -
    JAKARTA_OFFSET_MS
  );
}

const DEVICE_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

type Challenge = { userId: string; email: string; version: number };

@Injectable()
export class LoginOtpService {
  private readonly logger = new Logger(LoginOtpService.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  private digest(challengeId: string, code: string) {
    return createHmac(
      'sha256',
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    )
      .update(`login-otp:${challengeId}:${code}`)
      .digest('hex');
  }

  private async evaluate(script: string, keys: string[], args: string[]) {
    try {
      return await this.redis.eval(script, keys.length, ...keys, ...args);
    } catch {
      this.logger.error('OTP storage unavailable');
      throw new ServiceUnavailableException({
        message: 'Login verification unavailable. Please try again later.',
        code: 'OTP_UNAVAILABLE',
      });
    }
  }

  private limited(seconds: number): never {
    throw new HttpException(
      {
        message: `Too many OTP requests. Try again in ${seconds} seconds.`,
        retryAfter: seconds,
      },
      429,
    );
  }

  async isTrustedToday(
    userId: string,
    email: string,
    version: number,
    deviceToken?: string,
  ) {
    if (!deviceToken || !DEVICE_TOKEN_PATTERN.test(deviceToken)) return false;
    const expected = JSON.stringify({
      email,
      version,
      expiresAt: nextJakartaMidnight(Date.now()),
    });
    const result = await this.evaluate(
      `return redis.call('GET', KEYS[1])`,
      [`otp:trusted:${userId}:${this.digest('trusted-device', deviceToken)}`],
      [],
    );
    return result === expected;
  }

  async trustUntilMidnight(
    userId: string,
    email: string,
    version: number,
    existingToken?: string,
  ) {
    const token =
      existingToken && DEVICE_TOKEN_PATTERN.test(existingToken)
        ? existingToken
        : randomBytes(32).toString('hex');
    const now = Date.now();
    const expiresAt = nextJakartaMidnight(now);
    await this.evaluate(
      `return redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])`,
      [`otp:trusted:${userId}:${this.digest('trusted-device', token)}`],
      [JSON.stringify({ email, version, expiresAt }), String(expiresAt - now)],
    );
    return { token, expiresAt };
  }

  async send(userId: string, email: string, version: number, name = 'there') {
    const challengeId = randomUUID();
    const code = randomInt(0, 1000000).toString().padStart(6, '0');
    const now = Date.now();
    const wait = Number(
      await this.evaluate(
        `
      local blocked = redis.call('PTTL', KEYS[3])
      if tonumber(redis.call('GET', KEYS[3]) or '0') >= 5 then return blocked end
      local cooldown = redis.call('PTTL', KEYS[2])
      if cooldown > 0 then return cooldown end
      redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1] - 3600000)
      if redis.call('ZCARD', KEYS[1]) >= 5 then
        local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
        return tonumber(oldest[2]) + 3600000 - ARGV[1]
      end
      redis.call('ZADD', KEYS[1], ARGV[1], ARGV[2])
      redis.call('PEXPIRE', KEYS[1], 3600000)
      redis.call('SET', KEYS[2], '1', 'PX', 60000)
      redis.call('SET', KEYS[4], ARGV[2] .. ':' .. ARGV[3], 'PX', 300000)
      redis.call('SET', KEYS[5], ARGV[4], 'PX', 300000)
      return 0
    `,
        [
          `otp:sent:${userId}`,
          `otp:cooldown:${userId}`,
          `otp:fail:${userId}`,
          `otp:active:${userId}`,
          `otp:challenge:${challengeId}`,
        ],
        [
          String(now),
          challengeId,
          this.digest(challengeId, code),
          JSON.stringify({ userId, email, version }),
        ],
      ),
    );
    if (wait > 0) this.limited(Math.ceil(wait / 1000));
    try {
      await this.mail.sendNow({
        to: email,
        ...buildLoginOtpEmail(name, code),
        category: 'login-otp',
      });
    } catch {
      await this.evaluate(
        `if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) end return redis.call('DEL', KEYS[2])`,
        [`otp:active:${userId}`, `otp:challenge:${challengeId}`],
        [`${challengeId}:${this.digest(challengeId, code)}`],
      );
      this.logger.warn('OTP email delivery failed');
      throw new ServiceUnavailableException({
        message:
          'Unable to send verification email. Please retry after 60 seconds.',
        code: 'OTP_UNAVAILABLE',
      });
    }
    const [local, domain] = email.split('@');
    return {
      challengeId,
      maskedEmail: `${local.slice(0, 1)}***@${domain}`,
      expiresAt: now + 300000,
      resendAvailableAt: now + 60000,
    };
  }

  async read(challengeId: string): Promise<Challenge> {
    const result = await this.evaluate(
      `return redis.call('GET', KEYS[1])`,
      [`otp:challenge:${challengeId}`],
      [],
    );
    if (typeof result !== 'string')
      throw new UnauthorizedException('Code expired. Please sign in again.');
    return JSON.parse(result) as Challenge;
  }

  async consume(challengeId: string, userId: string, code: string) {
    const result = Number(
      await this.evaluate(
        `
      if tonumber(redis.call('GET', KEYS[2]) or '0') >= 5 then return redis.call('PTTL', KEYS[2]) end
      local active = redis.call('GET', KEYS[1])
      if not active or string.sub(active, 1, 36) ~= ARGV[1] then return -1 end
      if active ~= ARGV[2] then
        local count = redis.call('INCR', KEYS[2])
        if count == 1 then redis.call('PEXPIRE', KEYS[2], 900000) end
        if count >= 5 then return redis.call('PTTL', KEYS[2]) end
        return -1
      end
      redis.call('DEL', KEYS[1], KEYS[3])
      return 0
    `,
        [
          `otp:active:${userId}`,
          `otp:fail:${userId}`,
          `otp:challenge:${challengeId}`,
        ],
        [challengeId, `${challengeId}:${this.digest(challengeId, code)}`],
      ),
    );
    if (result > 0) this.limited(Math.ceil(result / 1000));
    if (result < 0)
      throw new UnauthorizedException('Invalid or expired verification code.');
  }
}
