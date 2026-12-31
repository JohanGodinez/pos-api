import { StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';

function buildCorsOrigin() {
  const explicitOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const baseDomain = process.env.BASE_DOMAIN?.trim().toLowerCase().replace(/^\.+|\.+$/g, '');

  if (!baseDomain) {
    return explicitOrigins.length === 1 ? explicitOrigins[0] : explicitOrigins;
  }

  return (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    if (!origin || explicitOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    try {
      const hostname = new URL(origin).hostname.toLowerCase();
      if (hostname === baseDomain || hostname.endsWith(`.${baseDomain}`)) {
        callback(null, true);
        return;
      }
    } catch {
      // Origen mal formado: rechazado abajo.
    }
    callback(null, false);
  };
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  app.enableCors({
    origin: buildCorsOrigin(),
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Slug', 'X-Platform-Key'],
  });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
