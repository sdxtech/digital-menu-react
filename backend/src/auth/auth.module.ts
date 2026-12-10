import { TurnstileService } from './turnstile.service';
import { ExportCaptchaGuard } from './guards/export-captcha.guard';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { SitesModule } from '../sites/sites.module';
import { UsersModule } from '../users/users.module';
import { LoginOtpService } from './login-otp.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { resolveExpiresIn } from './jwt.utils';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { AuthThrottleGuard } from './guards/auth-throttle.guard';
import { MailModule } from '../mail/mail.module';
import { EulaStorageModule } from '../eula/eula-storage.module';

@Module({
  imports: [
    UsersModule,
    SitesModule,
    MailModule,
    EulaStorageModule,
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const accessExpiresIn = resolveExpiresIn(
          config.get<string>('JWT_ACCESS_EXPIRES_IN'),
          '8h',
        );

        return {
          secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
          signOptions: { expiresIn: accessExpiresIn },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    TurnstileService,
    ExportCaptchaGuard,
    AuthService,
    LoginOtpService,
    JwtStrategy,
    JwtAuthGuard,
    RolesGuard,
    AuthThrottleGuard,
  ],
  exports: [
    TurnstileService,
    ExportCaptchaGuard,
    JwtAuthGuard,
    RolesGuard,
    JwtModule,
  ],
})
export class AuthModule {}
