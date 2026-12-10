import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { SetMetadata } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { TurnstileService } from './turnstile.service';
import { AuthService } from './auth.service';
import { AllowPendingEula } from './decorators/allow-pending-eula.decorator';
import { AppRole } from './roles.constants';
import { UseFilters } from '@nestjs/common';
import { OtpRateLimitFilter } from './otp-rate-limit.filter';
import { OtpChallengeDto, VerifyOtpDto } from './dto/login-otp.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RefreshDto } from './dto/refresh.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthThrottleGuard } from './guards/auth-throttle.guard';
import type { AuthenticatedRequest } from './types/authenticated-request.type';
import { UsersService } from '../users/users.service';
import type { Request, Response } from 'express';
import * as bcrypt from 'bcrypt';
import { MailService } from '../mail/mail.service';
import { EMAIL_LOGO_URL } from '../mail/mail.constants';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SitesService, type SiteSummary } from '../sites/sites.service';

const REFRESH_COOKIE_NAME = 'dm_refresh_token';
const TRUSTED_DEVICE_COOKIE_NAME = 'dm_otp_device';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly sites: SitesService,
    private readonly turnstile: TurnstileService,
  ) {}

  @UseFilters(OtpRateLimitFilter)
  @Post('register')
  @SetMetadata('isPublic', true)
  @UseGuards(AuthThrottleGuard)
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto.name, dto.email, dto.password);
  }

  @UseFilters(OtpRateLimitFilter)
  @Post('login')
  @SetMetadata('isPublic', true)
  @UseGuards(AuthThrottleGuard)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.turnstile.verify(dto.captchaToken, 'login');
    const result = await this.auth.login(
      dto.email,
      dto.password,
      this.readCookie(req, TRUSTED_DEVICE_COOKIE_NAME),
    );
    if ('accessToken' in result)
      this.setRefreshCookie(res, result.refreshToken);
    return result;
  }

  @UseFilters(OtpRateLimitFilter)
  @Post('login/otp/resend')
  @SetMetadata('isPublic', true)
  @UseGuards(AuthThrottleGuard)
  resendOtp(@Body() dto: OtpChallengeDto) {
    return this.auth.resendOtp(dto.challengeId);
  }

  @UseFilters(OtpRateLimitFilter)
  @Post('login/otp/verify')
  @SetMetadata('isPublic', true)
  @UseGuards(AuthThrottleGuard)
  async verifyOtp(
    @Body() dto: VerifyOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { trustedDevice, ...tokens } = await this.auth.verifyOtp(
      dto.challengeId,
      dto.code,
      this.readCookie(req, TRUSTED_DEVICE_COOKIE_NAME),
    );
    this.setRefreshCookie(res, tokens.refreshToken);
    res.cookie(TRUSTED_DEVICE_COOKIE_NAME, trustedDevice.token, {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: '/',
      expires: new Date(trustedDevice.expiresAt),
    });
    return tokens;
  }

  @Post('refresh')
  @UseGuards(AuthThrottleGuard)
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookieToken = this.readCookie(req, REFRESH_COOKIE_NAME);
    const refreshToken = dto.refreshToken ?? cookieToken;
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const tokens = await this.auth.refresh(refreshToken);
    this.setRefreshCookie(res, tokens.refreshToken);
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  @Get('session')
  @AllowPendingEula()
  @UseGuards(JwtAuthGuard)
  async session(@Req() req: AuthenticatedRequest) {
    const user = await this.users.findByIdWithSessionState(req.user.sub);
    if (
      !user?.isActive ||
      !user.sid ||
      user.sid !== req.user.sid ||
      !user.lastActivityAt
    )
      throw new UnauthorizedException('SESSION_REVOKED');
    const configured = Number(
      this.config.get<string>('AUTH_IDLE_TIMEOUT_MINUTES'),
    );
    const timeoutMs =
      user.sessionIdleTimeoutMs ?? (configured > 0 ? configured : 480) * 60_000;
    return {
      sid: user.sid,
      timeoutMs,
      lastActivityAt: user.lastActivityAt.getTime(),
      serverNow: Date.now(),
    };
  }

  @Post('activity')
  @AllowPendingEula()
  @UseGuards(JwtAuthGuard)
  async activity(
    @Req() req: AuthenticatedRequest,
    @Body() body: { activityAt?: number },
  ) {
    if (
      body.activityAt !== undefined &&
      (!Number.isFinite(body.activityAt) || body.activityAt > Date.now() + 5000)
    ) {
      throw new BadRequestException('Invalid activity timestamp');
    }
    const state = await this.session(req);
    const user = await this.users.recordActivity(
      req.user.sub,
      state.sid,
      state.timeoutMs,
      body.activityAt,
    );
    if (!user?.lastActivityAt)
      throw new UnauthorizedException('SESSION_IDLE_TIMEOUT');
    return {
      ...state,
      lastActivityAt: user.lastActivityAt.getTime(),
      serverNow: Date.now(),
    };
  }

  @Post('logout')
  @AllowPendingEula()
  @UseGuards(JwtAuthGuard)
  async logout(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (
      req.user.sid &&
      (await this.users.revokeSession(req.user.sub, req.user.sid))
    ) {
      this.clearRefreshCookie(res);
    }
    return { ok: true };
  }

  @Get('me')
  @AllowPendingEula()
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: AuthenticatedRequest) {
    const { sub, name, email, roles, appRole, site, siteId, siteName, sites } =
      req.user;
    const storedUser = await this.users.findById(sub);
    const storedPrimarySite = storedUser?.siteId
      ? await this.sites.findById(String(storedUser.siteId))
      : null;
    const primarySummary = storedPrimarySite
      ? this.sites.toSummary(storedPrimarySite)
      : undefined;
    const effectiveSite = primarySummary?.code ?? site;
    const assignedSites =
      appRole === AppRole.FinanceController
        ? (sites ?? [])
        : Array.from(
            new Set([
              ...(effectiveSite ? [effectiveSite] : []),
              ...(storedUser?.sites?.length ? storedUser.sites : (sites ?? [])),
            ]),
          );
    const siteSummaries = assignedSites?.length
      ? await this.sites.findSummariesByCodes(assignedSites)
      : new Map<string, SiteSummary>();
    const siteOptions = (assignedSites ?? []).map((code) => {
      const summary = siteSummaries.get(code);
      return { code, name: summary?.name ?? code };
    });
    const corporateSite = req.user.corporateSite === true;
    const approvalSiteOptions = corporateSite
      ? await this.sites.findApprovalSites()
      : [];
    const materialReferenceSites =
      corporateSite && effectiveSite
        ? await this.sites.findMaterialSourceSites(effectiveSite)
        : [];
    return {
      id: sub,
      name,
      email,
      roles,
      appRole,
      site: effectiveSite,
      siteId: primarySummary?.id ?? siteId,
      siteName: primarySummary?.name ?? siteName,
      sites: assignedSites,
      siteOptions,
      corporateSite,
      approvalSiteOptions: approvalSiteOptions.map(({ code, name }) => ({
        code,
        name,
      })),
      materialReferenceSites: materialReferenceSites.map(({ code, name }) => ({
        code,
        name,
      })),
    };
  }

  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  async updateProfile(
    @Req() req: AuthenticatedRequest,
    @Body() dto: { name: string },
  ) {
    const userId = req.user.sub;
    return this.users.updateById(userId, { name: dto.name });
  }

  @Patch('password')
  @UseGuards(JwtAuthGuard)
  async updatePassword(
    @Req() req: AuthenticatedRequest,
    @Body() dto: { currentPassword?: string; newPassword?: string },
  ) {
    const userId = req.user.sub;

    const user = await this.users.findByEmail(req.user.email, true);
    if (!user) throw new NotFoundException('User account missing.');

    const isCurrentMatch = await bcrypt.compare(
      dto.currentPassword || '',
      user.passwordHash,
    );
    if (!isCurrentMatch) {
      throw new BadRequestException(
        'Your current password entry is incorrect.',
      );
    }

    return this.users.updatePassword(userId, dto.newPassword || '');
  }

  @Post('forgot-password')
  @SetMetadata('isPublic', true)
  @UseGuards(AuthThrottleGuard)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    const user = await this.users.findByEmail(dto.email);

    if (user && user.isActive !== false) {
      const token = randomBytes(32).toString('hex');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      const appBaseUrl = this.config.getOrThrow<string>('APP_BASE_URL');
      const resetUrl = `${appBaseUrl}/reset-password?token=${encodeURIComponent(token)}`;
      const logoUrl = EMAIL_LOGO_URL;

      await this.users.setPasswordResetToken(user.id, tokenHash, expiresAt);
      try {
        await this.mail.enqueue({
          to: user.email,
          subject: 'Reset your SPICES password',
          text: `Use this link to reset your password within 30 minutes: ${resetUrl}`,
          html: `<div style="font-family:Arial,sans-serif;max-width:640px;color:#0f172a"><img src="${logoUrl}" alt="SPICES" width="140" style="display:block;width:140px;max-width:100%;height:auto;margin:0 0 20px;border:0" /><h2>Reset your password</h2><p>A password reset was requested for your SPICES account.</p><p style="margin-top:24px"><a href="${resetUrl}" style="background:#2563eb;color:#fff;padding:10px 16px;text-decoration:none;border-radius:6px">Reset password</a></p><p>This link expires in 30 minutes. If you did not request it, you can ignore this email.</p><p style="margin-top:24px;color:#64748b;font-size:12px">Note : This is an automated notification from SPICES, please do not reply.</p><img src="${logoUrl}" alt="SPICES" width="140" style="display:block;width:140px;max-width:100%;height:auto;margin:16px 0 0;border:0" /></div>`,
          category: 'password-reset',
          deduplicationKey: `password-reset-${user.id}-${tokenHash}`,
        });
      } catch (error) {
        this.logger.error(
          `Failed to enqueue password reset email: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return {
      ok: true,
      message:
        'If that email exists in our system, a recovery link has been dispatched.',
    };
  }

  @Post('reset-password')
  @SetMetadata('isPublic', true)
  @UseGuards(AuthThrottleGuard)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    const user = await this.users.consumePasswordResetToken(tokenHash);
    if (!user) {
      throw new BadRequestException(
        'This recovery link is invalid or has expired.',
      );
    }

    await this.users.updatePassword(user.id, dto.newPassword);

    return {
      ok: true,
      message: 'Password updated successfully.',
    };
  }

  private setRefreshCookie(res: Response, refreshToken: string) {
    const secure = this.config.get<string>('NODE_ENV') === 'production';
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/auth',
    });
  }

  private clearRefreshCookie(res: Response) {
    const secure = this.config.get<string>('NODE_ENV') === 'production';
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/auth',
    });
  }

  private readCookie(req: Request, name: string) {
    const rawCookie = req.headers.cookie;
    if (!rawCookie) return undefined;

    const parts = rawCookie.split(';');
    for (const part of parts) {
      const [rawKey, ...rawValue] = part.trim().split('=');
      if (rawKey !== name) continue;
      const joinedValue = rawValue.join('=').trim();
      if (!joinedValue) return undefined;
      try {
        return decodeURIComponent(joinedValue);
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}
