import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { loadEnv } from './config/env';
import { assertEnvironment, hostOf } from './config/environment-guard';
import { oauthReadinessProblems } from './plaid/link-token';
import { PlaidExceptionFilter } from './plaid/plaid-exception.filter';
import { rawBodyJson } from './plaid/raw-body.middleware';

async function bootstrap(): Promise<void> {
  const logger = new Logger('bootstrap');

  // Validate env before starting the server: booting up and failing on the
  // first card connection is much worse than refusing to start.
  const env = loadEnv();

  // Before touching the database or Plaid: the environment must be consistent.
  // A mismatch here is how test data leaks into production.
  assertEnvironment({
    appEnv: env.APP_ENV,
    plaidEnv: env.PLAID_ENV,
    databaseHost: hostOf(env.DATABASE_URL_POOLED ?? env.DATABASE_URL),
    expectedDatabaseHost: env.EXPECTED_DATABASE_HOST,
  });

  const app = await NestFactory.create(AppModule);

  // Raw body applies only to the webhook route: verification compares the hash
  // of what arrived byte for byte, and re-serializing JSON would break the hash.
  app.use('/plaid/webhook', rawBodyJson());

  // The API never touches the queue: webhooks are recorded as rows and the
  // worker turns them into jobs (see plaid/webhook-outbox.ts). The queue's
  // pool did not survive the machine suspending between requests.
  app.enableShutdownHooks();

  // Without this filter, every Plaid error reaches the app as an opaque 500,
  // and it can't tell whether to offer "try again" or open the reconnection screen.
  app.useGlobalFilters(new PlaidExceptionFilter());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  SwaggerModule.setup(
    'docs',
    app,
    SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Credit Card Limits')
        .setDescription('API for the credit card limits tracker app')
        .setVersion('0.1.0')
        .build(),
    ),
  );

  // OAuth is what blocks major banks. Warning here is better than finding out
  // when a user tries to connect Chase.
  for (const platform of ['web', 'ios', 'android'] as const) {
    for (const problem of oauthReadinessProblems(env, platform)) {
      logger.warn(problem);
    }
  }

  await app.listen(env.PORT);
  logger.log(`API at http://localhost:${env.PORT} · docs at /docs · Plaid ${env.PLAID_ENV}`);
}

void bootstrap();
