import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { parseCorsOrigins } from './common/cors.utils';

export function configureApp(app: INestApplication) {
  const config = app.get(ConfigService);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()',
    );
    next();
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const origins = parseCorsOrigins(config.getOrThrow<string>('CORS_ORIGIN'));
  app.enableCors({
    origin: origins,
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  });

  app.use('/superadmin/eula/versions', json({ limit: '5mb' }));
  // Nest skips its default JSON parser once a JSON parser is registered.
  app.use(json());
}

export async function createNestApp() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  return app;
}
