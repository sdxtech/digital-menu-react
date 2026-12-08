import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import type { Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import { SitesService } from '../sites/sites.service';
import { expiresInToMs, resolveExpiresIn } from './jwt.utils';
import { AppRole } from './roles.constants';
import { LoginOtpService } from './login-otp.service';

const DEFAULT_IDLE_TIMEOUT_MINUTES = 8 * 60;

type UserSiteInput = {
  roles?: AppRole[];
  sites?: string[];
  siteId?: string | Types.ObjectId | null;
};

type AuthSiteContext = {
  site?: string;
  siteId?: string;
  siteName?: string;
  sites?: string[];
};

@Injectable()
export class AuthService {
  private readonly idleTimeoutMs: number;

  constructor(
    private readonly users: UsersService,
    private readonly sites: SitesService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly otp: LoginOtpService,
  ) {
    this.idleTimeoutMs = this.resolveIdleTimeoutMs(
      this.config.get<string>('AUTH_IDLE_TIMEOUT_MINUTES'),
    );
  }

  async register(name: string, email: string, password: string) {
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await this.users.create({ name, email, passwordHash });

    return this.otp.send(
      user.id,
      user.email,
      user.sessionVersion ?? 0,
      user.name,
    );
  }

  async login(email: string, password: string, deviceToken?: string) {
    const user = await this.users.findByEmail(email, true);
    if (!user) throw new UnauthorizedException('Invalid credentials');

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');
    if (!user.isActive) throw new UnauthorizedException('User disabled');

    const roles = user.roles;
    this.resolveAppRole(roles);
    const siteContext = await this.resolveUserSite(user);
    if (
      user.otpRequired === false ||
      (await this.otp.isTrustedToday(
        user.id,
        user.email,
        user.sessionVersion ?? 0,
        deviceToken,
      ))
    ) {
      const sid = randomUUID();
      const tokens = await this.issueTokens(
        user.id,
        user.name,
        user.email,
        roles,
        siteContext,
        user.sessionVersion ?? 0,
        sid,
        (user.idleTimeoutMinutes ?? this.idleTimeoutMs / 60_000) * 60_000,
      );
      if (
        !(await this.users.startSession(
          user.id,
          user.email,
          user.sessionVersion ?? 0,
          sid,
          tokens.refreshToken,
          (user.idleTimeoutMinutes ?? this.idleTimeoutMs / 60_000) * 60_000,
        ))
      )
        throw new UnauthorizedException('Login expired');
      return tokens;
    }
    return this.otp.send(
      user.id,
      user.email,
      user.sessionVersion ?? 0,
      user.name,
    );
  }

  async resendOtp(challengeId: string) {
    const challenge = await this.otp.read(challengeId);
    const user = await this.users.findById(challenge.userId);
    if (
      !user?.isActive ||
      user.email !== challenge.email ||
      (user.sessionVersion ?? 0) !== challenge.version
    ) {
      throw new UnauthorizedException('Login expired. Please sign in again.');
    }
    return this.otp.send(
      user.id,
      user.email,
      user.sessionVersion ?? 0,
      user.name,
    );
  }

  async verifyOtp(challengeId: string, code: string, deviceToken?: string) {
    const challenge = await this.otp.read(challengeId);
    const user = await this.users.findById(challenge.userId);
    if (
      !user?.isActive ||
      user.email !== challenge.email ||
      (user.sessionVersion ?? 0) !== challenge.version
    ) {
      throw new UnauthorizedException('Login expired. Please sign in again.');
    }
    const siteContext = await this.resolveUserSite(user);
    this.resolveAppRole(user.roles);
    await this.otp.consume(challengeId, challenge.userId, code);
    const sid = randomUUID();
    const tokens = await this.issueTokens(
      user.id,
      user.name,
      user.email,
      user.roles,
      siteContext,
      user.sessionVersion ?? 0,
      sid,
      (user.idleTimeoutMinutes ?? this.idleTimeoutMs / 60_000) * 60_000,
    );
    if (
      !(await this.users.startSession(
        user.id,
        user.email,
        user.sessionVersion ?? 0,
        sid,
        tokens.refreshToken,
        (user.idleTimeoutMinutes ?? this.idleTimeoutMs / 60_000) * 60_000,
      ))
    )
      throw new UnauthorizedException('Login expired');
    const trustedDevice = await this.otp.trustUntilMidnight(
      user.id,
      user.email,
      user.sessionVersion ?? 0,
      deviceToken,
    );
    return { ...tokens, trustedDevice };
  }

  async refresh(refreshToken: string) {
    let payload: {
      sub: string;
      sid?: string;
      jti?: string;
      sessionVersion?: number;
    };
    try {
      payload = await this.jwt.verifyAsync(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (!payload.sid || !payload.jti)
      throw new UnauthorizedException('Invalid refresh token');
    const user = await this.users.findByIdWithRefreshToken(payload.sub);
    if (
      !user?.isActive ||
      user.sid !== payload.sid ||
      !user.refreshTokenDigest ||
      (user.sessionVersion ?? 0) !== (payload.sessionVersion ?? 0)
    )
      throw new UnauthorizedException('Invalid refresh token');
    if (this.isSessionIdle(user.lastActivityAt, user.sessionIdleTimeoutMs)) {
      await this.users.revokeSession(user.id, payload.sid);
      throw new UnauthorizedException('SESSION_IDLE_TIMEOUT');
    }
    const tokens = await this.issueTokens(
      user.id,
      user.name,
      user.email,
      user.roles,
      await this.resolveUserSite(user),
      user.sessionVersion ?? 0,
      payload.sid,
      user.sessionIdleTimeoutMs ?? this.idleTimeoutMs,
    );
    if (
      !(await this.users.rotateSession(
        user.id,
        payload.sid,
        user.sessionVersion ?? 0,
        refreshToken,
        tokens.refreshToken,
        user.sessionIdleTimeoutMs ?? this.idleTimeoutMs,
      ))
    )
      throw new UnauthorizedException('Invalid refresh token');
    return tokens;
  }

  private resolveIdleTimeoutMs(value?: string) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return DEFAULT_IDLE_TIMEOUT_MINUTES * 60 * 1000;
    }
    return Math.floor(parsed) * 60 * 1000;
  }

  private isSessionIdle(lastActivityAt?: Date, timeoutMs = this.idleTimeoutMs) {
    if (!lastActivityAt) return false;
    return Date.now() - lastActivityAt.getTime() >= timeoutMs;
  }

  private resolveAppRole(roles: AppRole[] = []) {
    if (roles.includes(AppRole.Superadmin)) return 'superadmin';
    if (roles.includes(AppRole.UnitManager)) return 'unit-manager';
    if (roles.includes(AppRole.FinanceController)) return 'finance-controller';
    if (roles.includes(AppRole.Executive)) return 'executive';
    if (roles.includes(AppRole.CorporateChef)) return 'corporate-chef';
    if (roles.includes(AppRole.AdminSite)) return 'admin-site';
    if (roles.includes(AppRole.Storekeeper)) return 'storekeeper';
    if (roles.includes(AppRole.Chef)) return 'chef';
    throw new UnauthorizedException('User role is required');
  }

  private async resolveUserSite(user: UserSiteInput): Promise<AuthSiteContext> {
    if (user.roles?.includes(AppRole.Superadmin)) {
      return {};
    }

    const siteId = user.siteId ? String(user.siteId) : undefined;
    const assignedSites = (user.sites ?? [])
      .map((site) => site.trim())
      .filter(Boolean);
    if (siteId) {
      const site = await this.sites.findSummaryById(siteId);
      if (site) {
        return {
          site: site.code,
          siteId: site.id,
          siteName: site.name,
          sites: Array.from(new Set([site.code, ...assignedSites])),
        };
      }
    }

    const legacySite = assignedSites[0];
    if (legacySite) {
      const site = Array.from(
        (await this.sites.findSummariesByCodes([legacySite])).values(),
      )[0];
      if (site) {
        return {
          site: site.code,
          siteId: site.id,
          siteName: site.name,
          sites: assignedSites,
        };
      }

      return {
        site: legacySite,
        siteName: legacySite,
        sites: assignedSites,
      };
    }

    throw new UnauthorizedException('User site is required');
  }

  private async issueTokens(
    sub: string,
    name: string,
    email: string,
    roles: AppRole[],
    siteContext: AuthSiteContext,
    sessionVersion: number,
    sid: string,
    idleTimeoutMs = this.idleTimeoutMs,
  ) {
    const configuredAccessExpiresIn = resolveExpiresIn(
      this.config.get<string>('JWT_ACCESS_EXPIRES_IN'),
      '8h',
    );
    const accessExpiresIn = Math.max(
      1,
      Math.floor(
        Math.min(
          expiresInToMs(configuredAccessExpiresIn, 8 * 60 * 60_000),
          idleTimeoutMs / 2,
        ) / 1000,
      ),
    );
    const refreshExpiresIn = Math.ceil(idleTimeoutMs / 1000) + 120;
    const refreshSecret = this.config.getOrThrow<string>('JWT_REFRESH_SECRET');
    const appRole = this.resolveAppRole(roles);
    const refreshTokenId = randomUUID();

    const accessToken = await this.jwt.signAsync(
      {
        sub,
        name,
        email,
        roles,
        appRole,
        site: siteContext.site,
        siteId: siteContext.siteId,
        siteName: siteContext.siteName,
        sites: siteContext.sites,
        sessionVersion,
        sid,
      },
      { expiresIn: accessExpiresIn },
    );
    const refreshToken = await this.jwt.signAsync(
      { sub, jti: refreshTokenId, sessionVersion, sid },
      { secret: refreshSecret, expiresIn: refreshExpiresIn },
    );

    return { accessToken, refreshToken };
  }
}
