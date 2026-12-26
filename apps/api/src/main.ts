import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { validateStartupEnv } from './common/config/env';

async function bootstrap() {
  validateStartupEnv();
  const logger = new Logger('KINROUTE-API');
  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.enableCors({
    origin: process.env.WEB_ORIGIN || 'http://localhost:3000',
    credentials: true,
  });
  app.useGlobalFilters(new AllExceptionsFilter());

  const port = Number(process.env.PORT || 4000);
  await app.listen(port);
  logger.log(`KINROUTE API listening on http://localhost:${port}/api/v1`);
}

bootstrap();
