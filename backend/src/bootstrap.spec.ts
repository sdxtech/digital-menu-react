import { Body, Controller, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Server } from 'http';
import request from 'supertest';
import { configureApp } from './bootstrap';

jest.mock('./app.module', () => ({ AppModule: class {} }));

@Controller()
class BodyLimitTestController {
  @Post('superadmin/eula/versions')
  publish(@Body() body: { text: string }) {
    return { length: body.text.length };
  }

  @Post('other')
  other(@Body() body: { text: string }) {
    return { length: body.text.length };
  }
}

describe('JSON body limits', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [BodyLimitTestController],
      providers: [
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => 'http://localhost' },
        },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts a large EULA body while retaining the default limit elsewhere', async () => {
    const payload = { text: 'a'.repeat(2 * 1024 * 1024) };
    await request(app.getHttpServer() as Server)
      .post('/superadmin/eula/versions')
      .send(payload)
      .expect(201, { length: payload.text.length });
    await request(app.getHttpServer() as Server)
      .post('/other')
      .send(payload)
      .expect(413);
    await request(app.getHttpServer() as Server)
      .post('/superadmin/eula/versions')
      .send({ text: 'a'.repeat(5 * 1024 * 1024) })
      .expect(413);
  });
});
