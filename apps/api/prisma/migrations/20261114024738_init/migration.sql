-- CreateEnum
CREATE TYPE "ItemStatus" AS ENUM ('active', 'login_required', 'pending_expiration', 'revoked', 'removed');

-- CreateEnum
CREATE TYPE "LimitSource" AS ENUM ('plaid', 'derived', 'manual');

-- CreateEnum
CREATE TYPE "CardNetwork" AS ENUM ('visa', 'mastercard', 'amex', 'discover', 'other', 'unknown');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('pending', 'processing', 'processed', 'failed', 'rejected');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "appleSub" TEXT,
    "googleSub" TEXT,
    "email" TEXT,
    "name" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plaid_items" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "plaidItemId" TEXT NOT NULL,
    "accessTokenCiphertext" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "institutionName" TEXT,
    "institutionLogo" TEXT,
    "institutionColor" TEXT,
    "transactionsCursor" TEXT,
    "status" "ItemStatus" NOT NULL DEFAULT 'active',
    "errorCode" TEXT,
    "errorType" TEXT,
    "errorMessage" TEXT,
    "consentExpirationTime" TIMESTAMP(3),
    "lastSuccessfulSyncAt" TIMESTAMP(3),
    "lastSyncAttemptAt" TIMESTAMP(3),
    "lastBalanceRefreshAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "plaid_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "plaidAccountId" TEXT NOT NULL,
    "persistentAccountId" TEXT,
    "name" TEXT NOT NULL,
    "officialName" TEXT,
    "mask" TEXT,
    "subtype" TEXT,
    "balanceCurrentCents" BIGINT,
    "balanceAvailableCents" BIGINT,
    "bankLimitPlaidCents" BIGINT,
    "isoCurrencyCode" TEXT,
    "balanceLastUpdatedAt" TIMESTAMP(3),
    "balanceFetchedAt" TIMESTAMP(3),
    "bankLimitManualCents" BIGINT,
    "limitSource" "LimitSource",
    "myLimitCents" BIGINT,
    "nickname" TEXT,
    "cardNetwork" "CardNetwork" NOT NULL DEFAULT 'unknown',
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "plaidTransactionId" TEXT NOT NULL,
    "pendingTransactionId" TEXT,
    "pending" BOOLEAN NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "isoCurrencyCode" TEXT,
    "date" DATE NOT NULL,
    "authorizedDate" DATE,
    "datetime" TIMESTAMP(3),
    "authorizedDatetime" TIMESTAMP(3),
    "name" TEXT NOT NULL,
    "merchantName" TEXT,
    "merchantEntityId" TEXT,
    "logoUrl" TEXT,
    "website" TEXT,
    "personalFinanceCategory" JSONB,
    "paymentChannel" TEXT,
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plaid_webhook_events" (
    "id" UUID NOT NULL,
    "itemId" UUID,
    "plaidItemId" TEXT,
    "webhookType" TEXT NOT NULL,
    "webhookCode" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "verificationOk" BOOLEAN NOT NULL,
    "status" "WebhookStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "plaid_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plaid_api_calls" (
    "id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "plaidRequestId" TEXT,
    "plaidItemId" TEXT,
    "httpStatus" INTEGER,
    "durationMs" INTEGER,
    "errorCode" TEXT,
    "errorType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plaid_api_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "balance_snapshots" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "currentCents" BIGINT,
    "availableCents" BIGINT,
    "limitCents" BIGINT,
    "computedUsedCents" BIGINT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "balance_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "link_sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "linkSessionId" TEXT,
    "requestId" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'create',
    "institutionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'started',
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "link_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "my_limit_changes" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "fromCents" BIGINT,
    "toCents" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "my_limit_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_appleSub_key" ON "users"("appleSub");

-- CreateIndex
CREATE UNIQUE INDEX "users_googleSub_key" ON "users"("googleSub");

-- CreateIndex
CREATE UNIQUE INDEX "plaid_items_plaidItemId_key" ON "plaid_items"("plaidItemId");

-- CreateIndex
CREATE INDEX "plaid_items_userId_status_idx" ON "plaid_items"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_plaidAccountId_key" ON "accounts"("plaidAccountId");

-- CreateIndex
CREATE INDEX "accounts_userId_archivedAt_displayOrder_idx" ON "accounts"("userId", "archivedAt", "displayOrder");

-- CreateIndex
CREATE INDEX "accounts_itemId_idx" ON "accounts"("itemId");

-- CreateIndex
CREATE INDEX "accounts_persistentAccountId_idx" ON "accounts"("persistentAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_plaidTransactionId_key" ON "transactions"("plaidTransactionId");

-- CreateIndex
CREATE INDEX "transactions_accountId_date_plaidTransactionId_idx" ON "transactions"("accountId", "date" DESC, "plaidTransactionId");

-- CreateIndex
CREATE INDEX "transactions_userId_date_idx" ON "transactions"("userId", "date" DESC);

-- CreateIndex
CREATE INDEX "transactions_accountId_pending_idx" ON "transactions"("accountId", "pending");

-- CreateIndex
CREATE INDEX "transactions_pendingTransactionId_idx" ON "transactions"("pendingTransactionId");

-- CreateIndex
CREATE INDEX "plaid_webhook_events_status_receivedAt_idx" ON "plaid_webhook_events"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "plaid_webhook_events_plaidItemId_webhookCode_idx" ON "plaid_webhook_events"("plaidItemId", "webhookCode");

-- CreateIndex
CREATE INDEX "plaid_api_calls_plaidItemId_createdAt_idx" ON "plaid_api_calls"("plaidItemId", "createdAt");

-- CreateIndex
CREATE INDEX "plaid_api_calls_endpoint_createdAt_idx" ON "plaid_api_calls"("endpoint", "createdAt");

-- CreateIndex
CREATE INDEX "balance_snapshots_accountId_fetchedAt_idx" ON "balance_snapshots"("accountId", "fetchedAt" DESC);

-- CreateIndex
CREATE INDEX "link_sessions_userId_createdAt_idx" ON "link_sessions"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "my_limit_changes_accountId_createdAt_idx" ON "my_limit_changes"("accountId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "plaid_items" ADD CONSTRAINT "plaid_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "plaid_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plaid_webhook_events" ADD CONSTRAINT "plaid_webhook_events_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "plaid_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balance_snapshots" ADD CONSTRAINT "balance_snapshots_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "link_sessions" ADD CONSTRAINT "link_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "my_limit_changes" ADD CONSTRAINT "my_limit_changes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "my_limit_changes" ADD CONSTRAINT "my_limit_changes_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
