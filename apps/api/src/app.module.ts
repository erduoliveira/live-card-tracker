import { Module } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { type Env, loadEnv } from './config/env';
import { ENV } from './config/env.token';
import { prisma } from './db/prisma';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { googleJwks } from './auth/google-identity';
import { CardsController } from './cards/cards.controller';
import { CardsService } from './cards/cards.service';
import { TransactionsService } from './transactions/transactions.service';
import { HealthController } from './health/health.controller';
import { PlaidWebhookController } from './plaid/webhook.controller';
import { WebhookIntakeService } from './plaid/webhook-intake.service';
import { PlaidItemsService } from './plaid/plaid-items.service';
import { PlaidController } from './plaid/plaid.controller';
import { PrismaPlaidCallRecorder } from './plaid/plaid-call.recorder';
import { PlaidGateway } from './plaid/plaid.client';

export { ENV } from './config/env.token';

@Module({
  controllers: [
    HealthController,
    AuthController,
    PlaidController,
    PlaidWebhookController,
    CardsController,
  ],
  providers: [
    { provide: ENV, useFactory: (): Env => loadEnv() },
    { provide: PrismaClient, useValue: prisma },
    {
      provide: PlaidGateway,
      inject: [ENV, PrismaClient],
      useFactory: (env: Env, db: PrismaClient) =>
        new PlaidGateway(env, new PrismaPlaidCallRecorder(db)),
    },
    {
      provide: AuthService,
      inject: [PrismaClient, ENV],
      // Google's JWKS is resolved once and caches keys automatically.
      useFactory: (db: PrismaClient, env: Env) => new AuthService(db, env, googleJwks()),
    },
    AuthGuard,
    {
      provide: TransactionsService,
      inject: [PrismaClient],
      useFactory: (db: PrismaClient) => new TransactionsService(db),
    },
    {
      provide: CardsService,
      inject: [PrismaClient],
      useFactory: (db: PrismaClient) => new CardsService(db),
    },
    {
      provide: WebhookIntakeService,
      inject: [PrismaClient, PlaidGateway],
      useFactory: (db: PrismaClient, gateway: PlaidGateway) =>
        new WebhookIntakeService(db, gateway),
    },
    {
      provide: PlaidItemsService,
      inject: [PrismaClient, PlaidGateway, ENV],
      useFactory: (db: PrismaClient, gateway: PlaidGateway, env: Env) =>
        new PlaidItemsService(db, gateway, env),
    },
  ],
})
export class AppModule {}
