import { createHash } from 'crypto';
import { AuthController } from './auth.controller';

describe('AuthController password reset', () => {
  const makeController = () => {
    const users = {
      findByEmail: jest.fn(),
      setPasswordResetToken: jest.fn().mockResolvedValue(undefined),
      consumePasswordResetToken: jest.fn(),
      updatePassword: jest.fn().mockResolvedValue({ id: 'user-1' }),
      revokeSession: jest.fn().mockResolvedValue(undefined),
    };
    const config = {
      getOrThrow: jest.fn((key: string) => {
        if (key === 'APP_BASE_URL') return 'http://localhost:5173';
        throw new Error(`Missing ${key}`);
      }),
    };
    const mail = {
      enqueue: jest.fn().mockResolvedValue({ jobId: 'mail-1' }),
    };
    const controller = new AuthController(
      {} as never,
      users as never,
      config as never,
      mail as never,
      {} as never,
      { verify: jest.fn().mockResolvedValue(undefined) } as never,
    );
    return { controller, mail, users };
  };

  it('stores a hashed expiring token and emails only the raw token', async () => {
    const { controller, mail, users } = makeController();
    users.findByEmail.mockResolvedValue({
      id: 'user-1',
      email: 'chef@example.com',
      isActive: true,
    });

    await controller.forgotPassword({ email: 'chef@example.com' });

    expect(users.setPasswordResetToken).toHaveBeenCalledWith(
      'user-1',
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.any(Date),
    );
    const tokenHash = users.setPasswordResetToken.mock.calls[0]?.[1] as string;
    const mailInput = mail.enqueue.mock.calls[0]?.[0] as {
      text: string;
      html: string;
      deduplicationKey: string;
    };
    const rawToken = new URL(
      mailInput.text.split(' ').at(-1) ?? '',
    ).searchParams.get('token');
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/);
    expect(
      createHash('sha256')
        .update(rawToken ?? '')
        .digest('hex'),
    ).toBe(tokenHash);
    expect(mailInput.deduplicationKey).toContain(tokenHash);
    const imageSources = [
      ...mailInput.html.matchAll(/<img src="([^"]+)"/g),
    ].map((match) => match[1]);
    expect(imageSources).toEqual([
      'https://spices.systems/SPICES_LOGO_2.png?v=20260918',
      'https://spices.systems/SPICES_LOGO_2.png?v=20260918',
    ]);
    expect(mailInput.html).toContain('http://localhost:5173/reset-password?');
  });

  it('returns the same response without sending for an unknown account', async () => {
    const { controller, mail, users } = makeController();
    users.findByEmail.mockResolvedValue(null);

    const result = await controller.forgotPassword({
      email: 'unknown@example.com',
    });

    expect(result.ok).toBe(true);
    expect(mail.enqueue).not.toHaveBeenCalled();
    expect(users.setPasswordResetToken).not.toHaveBeenCalled();
  });

  it('consumes the hashed token before updating the password', async () => {
    const { controller, users } = makeController();
    const token = 'a'.repeat(64);
    users.consumePasswordResetToken.mockResolvedValue({ id: 'user-1' });

    await controller.resetPassword({ token, newPassword: 'new-secret' });

    expect(users.consumePasswordResetToken).toHaveBeenCalledWith(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(users.updatePassword).toHaveBeenCalledWith('user-1', 'new-secret');
  });
});

describe('AuthController daily OTP trust', () => {
  const setup = () => {
    const auth = { login: jest.fn(), verifyOtp: jest.fn() };
    const users = { revokeSession: jest.fn().mockResolvedValue(true) };
    const config = { get: jest.fn().mockReturnValue('production') };
    const response = {
      cookie: jest.fn<void, [string, string, object]>(),
      clearCookie: jest.fn<void, [string, object]>(),
    };
    const turnstile = { verify: jest.fn().mockResolvedValue(undefined) };
    const controller = new AuthController(
      auth as never,
      users as never,
      config as never,
      {} as never,
      {} as never,
      turnstile as never,
    );
    return { auth, users, response, controller, turnstile };
  };

  it('rejects login before checking credentials when CAPTCHA fails', async () => {
    const { controller, auth, turnstile, response } = setup();
    turnstile.verify.mockRejectedValue(new Error('captcha rejected'));
    await expect(
      controller.login(
        {
          email: 'u@example.com',
          password: 'password',
          captchaToken: 'invalid',
        },
        { headers: {} } as never,
        response as never,
      ),
    ).rejects.toThrow('captcha rejected');
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('sets the daily HttpOnly cookie only after OTP verification and keeps its token out of the response body', async () => {
    const { auth, response, controller } = setup();
    const expiresAt = Date.parse('2026-12-09T00:00:00+07:00');
    auth.verifyOtp.mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      trustedDevice: { token: 'device-token', expiresAt },
    });
    const result = await controller.verifyOtp(
      { challengeId: 'challenge', code: '123456' },
      { headers: { cookie: 'dm_otp_device=previous-token' } } as never,
      response as never,
    );
    expect(auth.verifyOtp).toHaveBeenCalledWith(
      'challenge',
      '123456',
      'previous-token',
    );
    expect(response.cookie).toHaveBeenCalledWith(
      'dm_otp_device',
      'device-token',
      {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        expires: new Date(expiresAt),
      },
    );
    expect(result).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
  });

  it('sets a refresh cookie for trusted login and forwards the browser cookie', async () => {
    const { auth, response, controller } = setup();
    auth.login.mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
    });
    const result = await controller.login(
      { email: 'u@example.com', password: 'password', captchaToken: 'captcha' },
      { headers: { cookie: 'dm_otp_device=device-token' } } as never,
      response as never,
    );
    expect(auth.login).toHaveBeenCalledWith(
      'u@example.com',
      'password',
      'device-token',
    );
    expect(response.cookie).toHaveBeenCalledTimes(1);
    expect(response.cookie.mock.calls[0][0]).toBe('dm_refresh_token');
    expect(result).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
  });

  it('requests OTP without setting session cookies when trust is missing', async () => {
    const { auth, response, controller } = setup();
    auth.login.mockResolvedValue({ challengeId: 'challenge' });
    expect(
      await controller.login(
        {
          email: 'u@example.com',
          password: 'password',
          captchaToken: 'captcha',
        },
        { headers: {} } as never,
        response as never,
      ),
    ).toEqual({ challengeId: 'challenge' });
    expect(response.cookie).not.toHaveBeenCalled();
  });

  it('ignores malformed cookie encoding', async () => {
    const { auth, response, controller } = setup();
    auth.login.mockResolvedValue({ challengeId: 'challenge' });
    await controller.login(
      { email: 'u@example.com', password: 'password', captchaToken: 'captcha' },
      { headers: { cookie: 'dm_otp_device=%ZZ' } } as never,
      response as never,
    );
    expect(auth.login).toHaveBeenCalledWith(
      'u@example.com',
      'password',
      undefined,
    );
  });

  it('logs out the session while retaining daily browser trust', async () => {
    const { users, response, controller } = setup();
    await controller.logout(
      { user: { sub: 'user-1', sid: 'session-1' } } as never,
      response as never,
    );
    expect(users.revokeSession).toHaveBeenCalledWith('user-1', 'session-1');
    expect(response.clearCookie).toHaveBeenCalledTimes(1);
    expect(response.clearCookie.mock.calls[0][0]).toBe('dm_refresh_token');
  });
  it('does not clear the refresh cookie when an older logout no longer matches the active session', async () => {
    const { users, response, controller } = setup();
    users.revokeSession.mockResolvedValue(false);
    await controller.logout(
      { user: { sub: 'user-1', sid: 'old-session' } } as never,
      response as never,
    );
    expect(response.clearCookie).not.toHaveBeenCalled();
  });
});
