import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TurnstileService } from './turnstile.service';

describe('TurnstileService', () => {
  const setup = (provider = 'turnstile') => {
    const config = {
      get: jest.fn((key: string) => {
        const values: Record<string, string> = {
          CAPTCHA_PROVIDER: provider,
          TURNSTILE_SECRET_KEY: 'secret',
          TURNSTILE_ALLOWED_HOSTNAMES: 'spices.systems',
          RECAPTCHA_SECRET_KEY: 'google-secret',
          RECAPTCHA_ALLOWED_HOSTNAMES: 'spices.systems',
        };
        return values[key];
      }),
    };
    const redis = { set: jest.fn().mockResolvedValue('OK') };
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          success: true,
          hostname: 'spices.systems',
          action: 'login',
        }),
    } as Response);
    return {
      service: new TurnstileService(config as never, redis as never),
      redis,
      fetchMock,
    };
  };
  afterEach(() => jest.restoreAllMocks());

  it('verifies Google v2 using form data and its own secret without expecting an action', async () => {
    const { service, fetchMock, redis } = setup('recaptcha');
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({ success: true, hostname: 'spices.systems' }),
    } as Response);
    await service.verify('google-token', 'export');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://www.google.com/recaptcha/api/siteverify',
      expect.objectContaining({
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'secret=google-secret&response=google-token',
      }),
    );
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^recaptcha:/),
      'used',
      'EX',
      120,
      'NX',
    );
  });

  it('rejects Google responses for an unapproved hostname', async () => {
    const { service, fetchMock } = setup('recaptcha');
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ success: true, hostname: 'other.example' }),
    } as Response);
    await expect(
      service.verify('google-token', 'login'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an unknown provider before consuming a token or making a verification request', async () => {
    const { service, fetchMock, redis } = setup('other');
    await expect(service.verify('token', 'login')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('requires the selected provider configuration', async () => {
    const { service, fetchMock } = setup('recaptcha');
    const config = {
      get: (key: string) =>
        key === 'CAPTCHA_PROVIDER' ? 'recaptcha' : undefined,
    };
    const missing = new TurnstileService(config as never, {} as never);
    await expect(missing.verify('token', 'login')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(service.verify('', 'login')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('validates the action and claims a hash atomically', async () => {
    const { service, redis } = setup();
    await service.verify('token', 'login');
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^turnstile:[a-f0-9]{64}$/),
      'used',
      'EX',
      300,
      'NX',
    );
  });

  it.each([undefined, '', 'x'.repeat(2049)])(
    'rejects invalid token input',
    async (token) => {
      const { service, fetchMock } = setup();
      await expect(service.verify(token, 'login')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('rejects repeated claims before contacting Cloudflare', async () => {
    const { service, redis, fetchMock } = setup();
    redis.set.mockResolvedValue(null);
    await expect(service.verify('token', 'login')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { success: false, hostname: 'spices.systems', action: 'login' },
    { success: true, hostname: 'other.example', action: 'login' },
    { success: true, hostname: 'spices.systems', action: 'export' },
  ])('rejects an invalid verification response', async (result) => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(result),
    } as Response);
    await expect(service.verify('token', 'login')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('stops when Redis fails', async () => {
    const { service, redis, fetchMock } = setup();
    redis.set.mockRejectedValue(new Error('unavailable'));
    await expect(service.verify('token', 'login')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('identifies a backend secret key configuration failure', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          success: false,
          'error-codes': ['invalid-input-secret'],
        }),
    } as Response);
    await expect(service.verify('token', 'login')).rejects.toThrow(
      'Check the backend Turnstile secret key configuration.',
    );
  });

  it('identifies a hostname mismatch separately from widget failures', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          success: true,
          hostname: 'localhost',
          action: 'login',
        }),
    } as Response);
    await expect(service.verify('token', 'login')).rejects.toThrow(
      'hostname is not allowed by the backend configuration',
    );
  });

  it('stops when Siteverify times out', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockRejectedValue(new Error('timeout'));
    await expect(service.verify('token', 'login')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
