import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from './../src/app.module.js';

// `AuthModule` resuelve la clave de firma al importarse: se fija antes de
// importar `AppModule` para que el arranque no dependa del entorno (y para no
// tocar `.env`). HS256 exige 32 bytes o más.
vi.hoisted(() => {
  process.env.JWT_SECRET = 'pos-tpv-e2e-secreto-de-pruebas-de-al-menos-32-bytes';
});

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    // `DatabaseModule` exige `DATABASE_URL` al arrancar; esta prueba no consulta datos.
    process.env.DATABASE_URL ??= 'postgresql://pos:pos@localhost:5432/pos_tpv';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  afterEach(async () => {
    await app.close();
  });
});
