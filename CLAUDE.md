# Live Card Tracker — Architecture & Contributor Notes

Live Card Tracker shows how much of each credit card has been used, measured against the bank's credit limit **or** a lower personal limit defined by the user ("Your limit"). Data comes from Plaid (configured for US credit cards, USD / `en-US`). All code, comments, UI strings, docs, and commit messages are in English.

The core UI element is the **usage bar**. When Plaid does not provide a piece of data, the app shows less information rather than fabricating numbers.

## Workspace Map

```text
packages/shared   limit arithmetic, integer-cent money math, cent keypad
apps/api          NestJS + Prisma + pg-boss sync worker
apps/mobile       Expo (React Native, Android APK first)
```

Commands: `pnpm build` · `pnpm test` · `pnpm typecheck` · `pnpm db:up` · `pnpm dev:api` · `pnpm dev:worker`

## Environment Guard

`apps/api/src/config/environment-guard.ts` refuses to start the API or worker if `APP_ENV`, `PLAID_ENV`, and `EXPECTED_DATABASE_HOST` (when set) do not agree. This prevents accidentally pointing a sandbox deployment at a production database (or vice versa).

## Design Decisions That Cannot Be Deduced From Code Alone

- **Money is integer cents.** Stored as `BigInt` in PostgreSQL and represented as branded `Cents` (`number`) in TypeScript domain code — `JSON.stringify` cannot serialize `bigint` and the API is REST. `apps/api/src/cards/card-mapper.ts` is the only layer that bridges both representations.
- **"Used" = `limit - available`.** When Plaid omits `available`, it falls back to `current + pending`. When Plaid omits `limit`, the user enters it directly as part of the connection flow (not deferred to a hidden settings screen).
- **The server computes all derived card fields** (used, effective limit, remaining, usage tag). The mobile app does not recompute them so the app and future widgets never diverge. The sole exception is the live preview while editing "Your limit", which reuses the exact same pure functions from `@ret/shared`.
- **Color belongs to the card, not to usage.** Each card receives the first unused color from `CARD_PALETTE` (`packages/shared/src/cards.ts`) on import and stores it in `accounts.colorIndex`, so removing one card never repaints the others. Usage warnings are carried by the tag (`Almost maxed` at ≥ 90%, `Maxed out` at ≥ 100%), not by changing bar colors.
- **Thresholds use integer arithmetic** (`used * 100 >= limit * 90`) to avoid floating-point rounding discrepancies at boundaries. Legacy `band`/`bandLabel` fields remain in the API response for backwards compatibility while the current UI uses `tag`.
- **Removing a card archives rather than hard-deleting.** `DELETE /cards/:id` sets `archivedAt`. If it was the last active card on a Plaid item, the server calls Plaid's `/item/remove` first (Plaid bills per active connected item) and marks the item `removed`.
- **`/transactions/sync` cursors are committed inside the same database transaction as the transaction mutations.** This atomicity guarantees no missed or duplicated transactions across retries.
- **The worker runs in connect–drain–disconnect cycles.** Serverless Postgres providers (such as Neon) auto-suspend after ~5 minutes of idle time; a continuous poller keeps the database awake 24/7 and burns free-tier compute hours.

## Known Pitfalls — Do Not Repeat

- **Plaid does not return the card network.** Network detection uses regex matching on `official_name` (`card-network.ts`).
- **`redirect_uri` and `android_package_name` are mutually exclusive in `/link/token/create`.** Sending both returns `INVALID_FIELD`.
- **Legacy webhooks (`INITIAL_UPDATE`) must trigger a sync.** Plaid only sends `SYNC_UPDATES_AVAILABLE` after the first `/transactions/sync` call; ignoring legacy webhooks leaves new items permanently unsynced.
- **Unversioned build artifacts must be generated in every build environment.** Specifically: the Prisma client inside Docker images, and `packages/shared/dist/` before building the mobile APK (`eas-build-post-install` handles this on EAS).
- **`/health` must not query the database.** Platform health checks run every ~15s; querying Postgres there keeps serverless databases awake 24/7.
- **`min_machines_running = 0` on Fly.io** is required for `auto_stop_machines = "suspend"` to actually suspend the instance.
- **The API process never talks directly to `pg-boss`.** After machine suspension, stale `pg-boss` sockets hang until timeout. Instead, the API inserts incoming webhooks into `plaid_webhook_events` (`status = pending`), and the worker drains them into jobs on each cycle (`plaid/webhook-outbox.ts`) along with any items that have never synced.
- **Plaid Link Android SDK requires `minSdkVersion 25`.** Configured via `expo-build-properties` in `apps/mobile/app.config.ts`. Do not override `compileSdkVersion` / `targetSdkVersion` downward below Expo's defaults.
- **Unit tests cannot verify third-party API contracts.** Always test Plaid API field combinations against Plaid Sandbox or real responses rather than relying solely on mocked assertions.
