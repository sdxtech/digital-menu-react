import {
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { LoginOtpService, nextJakartaMidnight } from './login-otp.service';

describe('LoginOtpService', () => {
  const setup = () => {
    const redis = {
      eval: jest.fn<Promise<unknown>, unknown[]>().mockResolvedValue(0),
    };
    const mail = {
      sendNow: jest
        .fn<
          Promise<void>,
          [{ text?: string; html?: string; subject?: string }]
        >()
        .mockResolvedValue(undefined),
    };
    const config = { getOrThrow: jest.fn().mockReturnValue('test-secret') };
    return {
      redis,
      mail,
      service: new LoginOtpService(
        redis as never,
        mail as never,
        config as never,
      ),
    };
  };

  it('sends a six digit code and stores only its digest', async () => {
    const { service, redis, mail } = setup();
    const result = await service.send(
      'user',
      'user@example.com',
      2,
      '<Verdi & Team>',
    );
    const message = mail.sendNow.mock.calls[0][0] as { text: string };
    const code = message.text.match(/code is ([0-9]{6})/)?.[1];
    expect(code).toBeDefined();
    const email = mail.sendNow.mock.calls[0][0];
    expect(email.subject).toBe('SPICES - OTP to login');
    expect(email.html).toContain('Hi &lt;Verdi &amp; Team&gt;,');
    expect(email.html).not.toContain('<Verdi & Team>');
    expect(email.html).toContain(`>${code}</span>`);
    expect(email.html).toContain('<strong>5 minutes.</strong>');
    expect(email.html).toContain('SPICES_LOGO_2.png');
    expect(result.maskedEmail).toBe('u***@example.com');
    expect(result.expiresAt - result.resendAvailableAt).toBe(240000);
    const args = redis.eval.mock.calls[0];
    expect(args).not.toContain(code);
    expect(args).toContainEqual(expect.stringMatching(/^[a-f0-9]{64}$/));
  });

  it('rejects throttled sends before calling mail', async () => {
    const { service, redis, mail } = setup();
    redis.eval.mockResolvedValue(60000);
    await expect(
      service.send('user', 'u@example.com', 0),
    ).rejects.toBeInstanceOf(HttpException);
    expect(mail.sendNow).not.toHaveBeenCalled();
  });

  it('stops login when Redis is unavailable', async () => {
    const { service, redis, mail } = setup();
    redis.eval.mockRejectedValue(new Error('offline'));
    await expect(
      service.send('user', 'u@example.com', 0),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(mail.sendNow).not.toHaveBeenCalled();
  });

  it('invalidates the reserved challenge after delivery failure', async () => {
    const { service, redis, mail } = setup();
    mail.sendNow.mockRejectedValue(new Error('offline'));
    await expect(
      service.send('user', 'u@example.com', 0),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(redis.eval).toHaveBeenCalledTimes(2);
  });

  it('rejects missing challenges and invalid codes', async () => {
    const { service, redis } = setup();
    redis.eval.mockResolvedValue(null);
    await expect(service.read('missing')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    redis.eval.mockResolvedValue(-1);
    await expect(
      service.consume('challenge', 'user', '000001'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it.each([
    ['2026-12-08T00:00:00+07:00', '2026-12-09T00:00:00+07:00'],
    ['2026-12-08T08:00:00+07:00', '2026-12-09T00:00:00+07:00'],
    ['2026-12-08T23:59:59.999+07:00', '2026-12-09T00:00:00+07:00'],
    ['2026-12-31T23:59:59+07:00', '2027-01-01T00:00:00+07:00'],
  ])('expires trust at Jakarta midnight for %s', (now, expected) => {
    expect(nextJakartaMidnight(Date.parse(now))).toBe(Date.parse(expected));
  });

  it('binds trust to the account and password version until the next Jakarta day', async () => {
    const { service, redis } = setup();
    const token = 'a'.repeat(64);
    const clock = jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-12-08T08:00:00+07:00'));
    try {
      const trusted = await service.trustUntilMidnight(
        'user-1',
        'user@example.com',
        2,
        token,
      );
      expect(trusted).toEqual({
        token,
        expiresAt: Date.parse('2026-12-09T00:00:00+07:00'),
      });
      const storedKey = redis.eval.mock.calls[0][2];
      const storedValue = redis.eval.mock.calls[0][3];
      expect(storedKey).not.toContain(token);
      expect(redis.eval.mock.calls[0][4]).toBe(String(16 * 60 * 60 * 1000));
      redis.eval.mockResolvedValue(storedValue);
      clock.mockReturnValue(Date.parse('2026-12-08T23:59:59.999+07:00'));
      expect(
        await service.isTrustedToday('user-1', 'user@example.com', 2, token),
      ).toBe(true);
      expect(
        await service.isTrustedToday('user-1', 'changed@example.com', 2, token),
      ).toBe(false);
      expect(
        await service.isTrustedToday('user-1', 'user@example.com', 3, token),
      ).toBe(false);
      clock.mockReturnValue(Date.parse('2026-12-09T00:00:00+07:00'));
      expect(
        await service.isTrustedToday('user-1', 'user@example.com', 2, token),
      ).toBe(false);
      redis.eval.mockResolvedValue(null);
      expect(
        await service.isTrustedToday('user-2', 'user@example.com', 2, token),
      ).toBe(false);
      expect(redis.eval.mock.calls.at(-1)?.[2]).not.toBe(storedKey);
    } finally {
      clock.mockRestore();
    }
  });

  it('does not trust a missing or malformed browser cookie', async () => {
    const { service, redis } = setup();
    expect(await service.isTrustedToday('user', 'u@example.com', 0)).toBe(
      false,
    );
    expect(
      await service.isTrustedToday('user', 'u@example.com', 0, 'forged'),
    ).toBe(false);
    expect(redis.eval).not.toHaveBeenCalled();
    const trust = await service.trustUntilMidnight('user', 'u@example.com', 0);
    expect(trust.token).toMatch(/^[a-f0-9]{64}$/);
  });
});
