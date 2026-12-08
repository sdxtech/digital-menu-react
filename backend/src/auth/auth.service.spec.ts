import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { AppRole } from './roles.constants';

describe('AuthService', () => {
  const otp = {
    send: jest.fn().mockResolvedValue({ challengeId: 'challenge' }),
    read: jest.fn(),
    consume: jest.fn(),
    isTrustedToday: jest.fn().mockResolvedValue(false),
    trustUntilMidnight: jest
      .fn()
      .mockResolvedValue({ token: 'trusted-token', expiresAt: 1796749200000 }),
  };
  const env = {
    JWT_ACCESS_SECRET: 'access-secret',
    JWT_REFRESH_SECRET: 'refresh-secret',
    JWT_ACCESS_EXPIRES_IN: '8h',
    JWT_REFRESH_EXPIRES_IN: '8h',
    AUTH_IDLE_TIMEOUT_MINUTES: '480',
  };

  const makeConfig = () => ({
    get: jest.fn((key: string) => env[key as keyof typeof env]),
    getOrThrow: jest.fn((key: string) => {
      const value = env[key as keyof typeof env];
      if (!value) throw new Error(`Missing ${key}`);
      return value;
    }),
  });

  const makeUsers = () => ({
    create: jest.fn(),
    findByEmail: jest.fn(),
    findById: jest.fn(),
    findByIdWithRefreshToken: jest.fn(),
    startSession: jest.fn().mockResolvedValue(true),
    rotateSession: jest.fn().mockResolvedValue(true),
    revokeSession: jest.fn(),
  });

  const makeSites = () => ({
    findSummaryById: jest.fn(),
    findSummariesByCodes: jest.fn().mockResolvedValue(new Map()),
  });

  const makeJwt = () => ({
    signAsync: jest.fn(),
    verifyAsync: jest.fn(),
  });

  it('rotates refresh token on refresh', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    const refreshToken = 'old-refresh-token';
    const refreshTokenDigest = await bcrypt.hash(refreshToken, 10);
    users.findByIdWithRefreshToken.mockResolvedValue({
      id: 'user-1',
      sid: 'session-1',
      name: 'Chef',
      email: 'chef@corp.test',
      isActive: true,
      roles: [AppRole.Chef],
      sites: ['SITE-001'],
      lastActivityAt: new Date(),
      refreshTokenDigest,
    });
    jwt.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      sid: 'session-1',
      jti: 'refresh-1',
    });
    jwt.signAsync
      .mockResolvedValueOnce('new-access-token')
      .mockResolvedValueOnce('new-refresh-token');

    const result = await service.refresh(refreshToken);

    expect(result).toEqual({
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
    });
    expect(users.rotateSession).toHaveBeenCalledWith(
      'user-1',
      'session-1',
      0,
      refreshToken,
      'new-refresh-token',
      28800000,
    );
  });

  it('rejects refresh token when hash does not match', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    users.findByIdWithRefreshToken.mockResolvedValue({
      id: 'user-1',
      sid: 'session-1',
      name: 'Chef',
      email: 'chef@corp.test',
      isActive: true,
      roles: [AppRole.Chef],
      sites: ['SITE-001'],
      lastActivityAt: new Date(),
      refreshTokenDigest: await bcrypt.hash('another-token', 10),
    });
    jwt.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      sid: 'session-1',
      jti: 'refresh-1',
    });

    users.rotateSession.mockResolvedValue(false);
    await expect(service.refresh('wrong-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(users.startSession).not.toHaveBeenCalled();
  });

  it('rejects a refresh token issued before a password change', async () => {
    const users = makeUsers();
    const jwt = makeJwt();
    const service = new AuthService(
      users as never,
      makeSites() as never,
      jwt as never,
      makeConfig() as never,
      otp as never,
    );

    users.findByIdWithRefreshToken.mockResolvedValue({
      id: 'user-1',
      isActive: true,
      sessionVersion: 2,
      refreshTokenDigest: await bcrypt.hash('old-refresh-token', 10),
    });
    jwt.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      sid: 'session-1',
      jti: 'refresh-1',
      sessionVersion: 1,
    });

    await expect(service.refresh('old-refresh-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(users.startSession).not.toHaveBeenCalled();
  });

  it('revokes session when refresh token is idle-timed out', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    const refreshToken = 'old-refresh-token';
    users.findByIdWithRefreshToken.mockResolvedValue({
      id: 'user-1',
      sid: 'session-1',
      name: 'Chef',
      email: 'chef@corp.test',
      isActive: true,
      roles: [AppRole.Chef],
      sites: ['SITE-001'],
      lastActivityAt: new Date(Date.now() - 481 * 60 * 1000),
      refreshTokenDigest: await bcrypt.hash(refreshToken, 10),
    });
    jwt.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      sid: 'session-1',
      jti: 'refresh-1',
    });

    await expect(service.refresh(refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(users.revokeSession).toHaveBeenCalledWith('user-1', 'session-1');
  });

  it('issues tokens only after OTP verification', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    users.findByEmail.mockResolvedValue({
      id: 'user-1',
      sid: 'session-1',
      name: 'Chef',
      email: 'chef@corp.test',
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
      roles: [AppRole.Chef],
      sites: ['SITE-001'],
    });
    jwt.signAsync
      .mockResolvedValueOnce('access-token')
      .mockResolvedValueOnce('refresh-token');

    const result = await service.login('chef@corp.test', 'secret-pass');
    expect(jwt.signAsync).not.toHaveBeenCalled();
    users.findById.mockResolvedValue(await users.findByEmail('chef@corp.test'));
    otp.read.mockResolvedValue({
      userId: 'user-1',
      email: 'chef@corp.test',
      version: 0,
    });
    const verified = await service.verifyOtp('challenge', '000001');

    expect(result).toEqual({ challengeId: 'challenge' });
    expect(verified).toEqual({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      trustedDevice: { token: 'trusted-token', expiresAt: 1796749200000 },
    });
    expect(users.startSession).toHaveBeenCalledWith(
      'user-1',
      'chef@corp.test',
      expect.any(Number),
      expect.any(String),
      'refresh-token',
      28800000,
    );
  });

  it('rejects login when user has no assigned role', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    users.findByEmail.mockResolvedValue({
      id: 'user-1',
      name: 'No Role User',
      email: 'norole@corp.test',
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
      roles: [],
      sites: ['SITE-001'],
    });

    await expect(
      service.login('norole@corp.test', 'secret-pass'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.signAsync).not.toHaveBeenCalled();
    expect(users.startSession).not.toHaveBeenCalled();
  });

  it('rejects non-superadmin login when no site is assigned', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    users.findByEmail.mockResolvedValue({
      id: 'user-1',
      sid: 'session-1',
      name: 'Chef',
      email: 'chef@corp.test',
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
      roles: [AppRole.Chef],
      sites: [],
    });

    await expect(
      service.login('chef@corp.test', 'secret-pass'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.signAsync).not.toHaveBeenCalled();
    expect(users.startSession).not.toHaveBeenCalled();
  });

  it('allows superadmin login without a site assignment', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    users.findByEmail.mockResolvedValue({
      id: 'admin-1',
      name: 'Admin',
      email: 'admin@corp.test',
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
      roles: [AppRole.Superadmin],
      sites: [],
    });
    jwt.signAsync
      .mockResolvedValueOnce('access-token')
      .mockResolvedValueOnce('refresh-token');

    const result = await service.login('admin@corp.test', 'secret-pass');
    expect(jwt.signAsync).not.toHaveBeenCalled();
    users.findById.mockResolvedValue(
      await users.findByEmail('admin@corp.test'),
    );
    otp.read.mockResolvedValue({
      userId: 'admin-1',
      email: 'admin@corp.test',
      version: 0,
    });
    const verified = await service.verifyOtp('challenge', '000001');

    expect(result).toEqual({ challengeId: 'challenge' });
    expect(verified).toEqual({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      trustedDevice: { token: 'trusted-token', expiresAt: 1796749200000 },
    });
    expect(jwt.signAsync).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        sub: 'admin-1',
        roles: [AppRole.Superadmin],
        appRole: 'superadmin',
        site: undefined,
        siteId: undefined,
        siteName: undefined,
      }),
      { expiresIn: 14400 },
    );
    expect(users.startSession).toHaveBeenCalledWith(
      'admin-1',
      'admin@corp.test',
      expect.any(Number),
      expect.any(String),
      'refresh-token',
      28800000,
    );
  });

  it('keeps superadmin site scope global in the issued access token', async () => {
    const users = makeUsers();
    const sites = makeSites();
    const jwt = makeJwt();
    const config = makeConfig();
    const service = new AuthService(
      users as never,
      sites as never,
      jwt as never,
      config as never,
      otp as never,
    );

    users.findByEmail.mockResolvedValue({
      id: 'admin-1',
      name: 'Admin',
      email: 'admin@corp.test',
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
      roles: [AppRole.Superadmin],
      sites: ['HQ'],
    });
    jwt.signAsync
      .mockResolvedValueOnce('access-token')
      .mockResolvedValueOnce('refresh-token');

    await service.login('admin@corp.test', 'secret-pass');
    expect(jwt.signAsync).not.toHaveBeenCalled();
    users.findById.mockResolvedValue(
      await users.findByEmail('admin@corp.test'),
    );
    otp.read.mockResolvedValue({
      userId: 'admin-1',
      email: 'admin@corp.test',
      version: 0,
    });
    await service.verifyOtp('challenge', '000001');

    expect(jwt.signAsync).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        sub: 'admin-1',
        roles: [AppRole.Superadmin],
        appRole: 'superadmin',
        site: undefined,
        siteId: undefined,
        siteName: undefined,
      }),
      { expiresIn: 14400 },
    );
  });
  it('logs in without sending an email when this browser is trusted today', async () => {
    const users = makeUsers();
    const jwt = makeJwt();
    const localOtp = {
      ...otp,
      isTrustedToday: jest.fn().mockResolvedValue(true),
      send: jest.fn(),
    };
    const service = new AuthService(
      users as never,
      makeSites() as never,
      jwt as never,
      makeConfig() as never,
      localOtp as never,
    );
    users.findByEmail.mockResolvedValue({
      id: 'user-1',
      sid: 'session-1',
      name: 'Chef',
      email: 'chef@corp.test',
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
      roles: [AppRole.Chef],
      sites: ['SITE-001'],
      sessionVersion: 2,
    });
    jwt.signAsync
      .mockResolvedValueOnce('access-token')
      .mockResolvedValueOnce('refresh-token');

    const result = await service.login(
      'chef@corp.test',
      'secret-pass',
      'browser-token',
    );

    expect(localOtp.isTrustedToday).toHaveBeenCalledWith(
      'user-1',
      'chef@corp.test',
      2,
      'browser-token',
    );
    expect(localOtp.send).not.toHaveBeenCalled();
    expect(result).toEqual({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
    });
    expect(users.startSession).toHaveBeenCalledWith(
      'user-1',
      'chef@corp.test',
      expect.any(Number),
      expect.any(String),
      'refresh-token',
      28800000,
    );
  });

  it('requires a correct password even when a browser token is supplied', async () => {
    const users = makeUsers();
    const jwt = makeJwt();
    const localOtp = {
      ...otp,
      isTrustedToday: jest.fn().mockResolvedValue(true),
      send: jest.fn(),
    };
    const service = new AuthService(
      users as never,
      makeSites() as never,
      jwt as never,
      makeConfig() as never,
      localOtp as never,
    );
    users.findByEmail.mockResolvedValue({
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
    });
    await expect(
      service.login('chef@corp.test', 'wrong-password', 'browser-token'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(localOtp.isTrustedToday).not.toHaveBeenCalled();
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('requires OTP when browser trust has expired', async () => {
    const users = makeUsers();
    const jwt = makeJwt();
    const localOtp = {
      ...otp,
      isTrustedToday: jest.fn().mockResolvedValue(false),
      send: jest.fn().mockResolvedValue({ challengeId: 'new-day' }),
    };
    const service = new AuthService(
      users as never,
      makeSites() as never,
      jwt as never,
      makeConfig() as never,
      localOtp as never,
    );
    users.findByEmail.mockResolvedValue({
      id: 'user-1',
      sid: 'session-1',
      name: 'Chef',
      email: 'chef@corp.test',
      passwordHash: await bcrypt.hash('secret-pass', 10),
      isActive: true,
      roles: [AppRole.Chef],
      sites: ['SITE-001'],
    });
    expect(
      await service.login('chef@corp.test', 'secret-pass', 'expired-token'),
    ).toEqual({ challengeId: 'new-day' });
    expect(jwt.signAsync).not.toHaveBeenCalled();
    expect(localOtp.send).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, true, false])(
    'uses per-user OTP policy %s on password login',
    async (otpRequired) => {
      const users = makeUsers();
      const jwt = makeJwt();
      const localOtp = {
        ...otp,
        isTrustedToday: jest.fn().mockResolvedValue(false),
        send: jest.fn().mockResolvedValue({ challengeId: 'challenge' }),
      };
      const service = new AuthService(
        users as never,
        makeSites() as never,
        jwt as never,
        makeConfig() as never,
        localOtp as never,
      );
      const user = {
        id: 'user-1',
        name: 'Chef',
        email: 'chef@corp.test',
        passwordHash: await bcrypt.hash('secret-pass', 4),
        isActive: true,
        roles: [AppRole.Chef],
        sites: ['SITE-001'],
        otpRequired,
      };
      users.findByEmail.mockResolvedValue(user);
      jwt.signAsync
        .mockResolvedValueOnce('access')
        .mockResolvedValueOnce('refresh');
      const result = await service.login(user.email, 'secret-pass');
      if (otpRequired === false) {
        expect(result).toEqual({
          accessToken: 'access',
          refreshToken: 'refresh',
        });
        expect(localOtp.isTrustedToday).not.toHaveBeenCalled();
        expect(localOtp.send).not.toHaveBeenCalled();
        expect(users.startSession).toHaveBeenCalled();
      } else {
        expect(result).toEqual({ challengeId: 'challenge' });
        expect(localOtp.send).toHaveBeenCalled();
        expect(users.startSession).not.toHaveBeenCalled();
      }

      await expect(service.login(user.email, 'wrong-password')).rejects.toThrow(
        'Invalid credentials',
      );
      user.isActive = false;
      await expect(service.login(user.email, 'secret-pass')).rejects.toThrow(
        'User disabled',
      );
    },
  );
});
