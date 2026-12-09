# Live Card Tracker

A self-hosted credit card usage tracker with an Android app (distributed as a standalone APK) backed by [Plaid](https://plaid.com).

Live Card Tracker shows how much of each credit card you have already used — measured against either your bank's credit limit **or** a lower personal limit you set yourself ("Your limit").

> [!NOTE]
> **Plaid & Regional Support**
> The Plaid integration is configured for **US credit cards** (`country_codes: ['US']`, USD / `en-US` formatting). Self-hosting requires your own Plaid account: Plaid **Sandbox** is free for testing with simulated cards, while connecting real bank accounts requires Plaid **Production** access (Limited Production or pay-as-you-go).

## Features

- **Per-card usage bars** — Each card gets a stable color from a palette, showing used balance against your bank limit or personal cap, with clear tags (`Almost maxed` at ≥ 90%, `Maxed out` at ≥ 100%).
- **Personal limits ("Your limit")** — Set a self-imposed spending limit lower than your bank's credit limit, with instant live preview on a cent-entry keypad.
- **Manual bank limit fallback** — When a bank does not report `balances.limit` via Plaid, the app prompts you right after connecting so you never get stuck with an empty card.
- **Portfolio overview** — Multi-segment summary bar across all active cards and total available credit.
- **Card detail & activity** — Pull-to-refresh balance and recent transactions, clear refund/payment labels, custom card nicknames, and card removal (which automatically cleans up the Plaid item when removing its last card).
- **Serverless-friendly background worker** — Webhooks are recorded immediately by the API, while a separate worker connects on a configurable schedule, drains queued syncs, reconciles periodically, and disconnects so serverless PostgreSQL instances can auto-suspend.

## Architecture

```mermaid
flowchart LR
    APK["Android App (Expo / React Native APK)"]
    API["API Server (NestJS)"]
    Worker["Sync Worker (pg-boss)"]
    DB[("PostgreSQL (Prisma)")]
    Plaid["Plaid API & Webhooks"]
    Google["Google OAuth (JWKS)"]

    APK -- "HTTPS + JWT" --> API
    APK -- "Native Plaid Link SDK" --> Plaid
    APK -- "Google Sign-In" --> Google
    API -- "Verify ID Token" --> Google
    API --> DB
    Plaid -- "Signed Webhooks" --> API
    Worker --> DB
    Worker -- "transactions/sync & accounts/get" --> Plaid
```

### Monorepo Layout

| Package | Path | Description |
| :--- | :--- | :--- |
| `@ret/shared` | `packages/shared` | Pure integer-cent money math, limit & usage calculations, cent keypad logic |
| `@ret/api` | `apps/api` | NestJS REST API, Prisma ORM, AES-256-GCM token cipher, Plaid client, and pg-boss sync worker |
| `@ret/mobile` | `apps/mobile` | Expo / React Native Android app (Expo Router, TanStack Query, Plaid Link SDK, Google Sign-In) |

---

## Prerequisites

- **Node.js** `>= 22`
- **pnpm** `10.x` (`corepack enable` or `npm i -g pnpm`)
- **Docker** (for local PostgreSQL or self-hosting)
- A **[Plaid](https://dashboard.plaid.com)** account (`PLAID_CLIENT_ID` and `PLAID_SECRET`)
- A **Google Cloud** project with OAuth 2.0 credentials (for Google Sign-In)
- For building the Android APK locally: **Java 17 (JDK)** + **Android SDK** (or an **Expo EAS** account for cloud builds)

---

## 1. Local Backend Setup

1. **Install dependencies and start PostgreSQL:**

   ```bash
   pnpm install
   pnpm db:up
   ```

2. **Configure environment variables:**

   ```bash
   cp apps/api/.env.example apps/api/.env
   ```

   Fill in `apps/api/.env`:
   - `DATABASE_URL` and `DATABASE_URL_POOLED`:
     `postgresql://ret:ret_local_dev@localhost:5433/ret?schema=public`
   - `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV=sandbox`
   - `TOKEN_ENCRYPTION_KEY`: generate with `openssl rand -base64 32`
   - `JWT_ACCESS_SECRET`: generate with `openssl rand -base64 32`
   - `GOOGLE_CLIENT_IDS`: your Google OAuth **Web** Client ID (see Section 2)
   - `PLAID_ANDROID_PACKAGE_NAME`: must match `ANDROID_PACKAGE_NAME` in `apps/mobile/.env`
   - `PLAID_WEBHOOK_URL`: optional in local dev; use a public HTTPS tunnel (such as `cloudflared` or `ngrok`) pointing to `https://<your-tunnel>/plaid/webhook` if you want to receive Plaid webhooks locally

3. **Generate Prisma client, run migrations, and build shared package:**

   ```bash
   pnpm --filter @ret/api prisma:generate
   pnpm db:migrate
   pnpm --filter @ret/shared build
   ```

4. **Start the API and Worker (in two terminals):**

   ```bash
   pnpm dev:api
   ```

   ```bash
   pnpm dev:worker
   ```

   - API runs at `http://localhost:3000`
   - OpenAPI / Swagger docs at `http://localhost:3000/docs`
   - Health check at `http://localhost:3000/health`

---

## 2. Google OAuth & Plaid Configuration

### Google Cloud Console (Sign-In)

The Android app authenticates using Google Play Services (`@react-native-google-signin/google-signin`) and sends the resulting ID token to the API for verification.

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), configure the **OAuth consent screen** (External, add your Google account as a test user if unpublished).
2. Create a **Web application** OAuth 2.0 Client ID:
   - Put this ID into `GOOGLE_CLIENT_IDS` in `apps/api/.env`.
   - Put the **same Web Client ID** into `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in `apps/mobile/.env`.
3. Create an **Android** OAuth 2.0 Client ID:
   - **Package name**: your chosen `ANDROID_PACKAGE_NAME` (e.g., `com.yourname.livecardtracker`).
   - **SHA-1 certificate fingerprint**: the SHA-1 of the keystore used to sign your APK (debug keystore for dev builds, release keystore for release APKs).
   - You do **not** need to paste the Android Client ID into `.env` — Google Play Services uses it automatically to authorize your app, and still mints the ID token with the Web Client ID audience.

To get the SHA-1 fingerprint of a keystore:

```bash
keytool -list -v -keystore /path/to/your.keystore -alias your-key-alias | grep SHA1
```

### Plaid Dashboard (Android OAuth Banks)

Major US banks (Chase, Capital One, Bank of America, etc.) require OAuth via Android App Links:

1. Open **Plaid Dashboard → Developers → API → Allowed Android package names**.
2. Add your `ANDROID_PACKAGE_NAME` (must match `PLAID_ANDROID_PACKAGE_NAME` in the API and `ANDROID_PACKAGE_NAME` in `apps/mobile/.env`).

---

## 3. Building the Android APK

The app uses native modules (`@react-native-google-signin/google-signin` and `react-native-plaid-link-sdk`), so it **cannot run in Expo Go** — you must build an Android APK.

First, configure the mobile environment:

```bash
cp apps/mobile/.env.example apps/mobile/.env
```

Edit `apps/mobile/.env`:

```dotenv
EXPO_PUBLIC_API_URL=https://your-api-domain.example.com
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=your-web-client-id.apps.googleusercontent.com
ANDROID_PACKAGE_NAME=com.yourname.livecardtracker
```

> Make sure `@ret/shared` is built before building the APK:
> ```bash
> pnpm --filter @ret/shared build
> ```

### Option A: Local APK Build (Gradle — No Expo Account Required)

1. Generate the native Android project from `app.config.ts`:

   ```bash
   pnpm --filter @ret/mobile prebuild
   ```

2. Build a debug APK (quick test) or a signed release APK:

   ```bash
   # Debug APK (uses Android's default debug.keystore)
   cd apps/mobile/android && ./gradlew assembleDebug
   # Output: apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk

   # Release APK (configure signing in android/app/build.gradle or sign afterwards with apksigner)
   cd apps/mobile/android && ./gradlew assembleRelease
   # Output: apps/mobile/android/app/build/outputs/apk/release/app-release.apk
   ```

3. Install on your Android device via ADB or copy the `.apk` file to your phone:

   ```bash
   adb install apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
   ```

### Option B: Cloud APK Build (Expo EAS)

1. Create an [Expo](https://expo.dev) project and set `EAS_PROJECT_ID` and `EXPO_OWNER` in `apps/mobile/.env` (or run `npx eas-cli init` inside `apps/mobile`).
2. Add your `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, and `ANDROID_PACKAGE_NAME` as EAS environment variables or keep them in `apps/mobile/.env`.
3. Build the APK:

   ```bash
   cd apps/mobile
   npx eas-cli build --profile apk --platform android
   ```

4. After the first build, retrieve the EAS-managed Android keystore SHA-1 via `npx eas-cli credentials -p android` and register it on your Android OAuth Client in Google Cloud Console.

---

## 4. Self-Hosting the Backend

### Option A: Docker Compose (VPS / Homelab)

1. Configure `apps/api/.env` (point `DATABASE_URL` and `DATABASE_URL_POOLED` to `postgresql://ret:ret_local_dev@postgres:5432/ret?schema=public`, or override `POSTGRES_USER` / `POSTGRES_PASSWORD`).
2. Start PostgreSQL, API, and Worker together:

   ```bash
   docker compose --profile selfhost up -d --build
   ```

3. Apply database migrations:

   ```bash
   docker compose --profile selfhost exec api pnpm exec prisma migrate deploy
   ```

4. Put a reverse proxy with HTTPS (Caddy, Nginx, Traefik, or Cloudflare Tunnel) in front of port `8080`.

### Option B: Fly.io + Neon PostgreSQL

A ready-to-customize template is provided in [`fly.toml.example`](fly.toml.example):

```bash
cp fly.toml.example fly.toml
# Edit `app` name and `primary_region` in fly.toml
fly apps create your-live-card-tracker
fly secrets set \
  DATABASE_URL="..." \
  DATABASE_URL_POOLED="..." \
  PLAID_CLIENT_ID="..." \
  PLAID_SECRET="..." \
  PLAID_ENV="production" \
  PLAID_WEBHOOK_URL="https://your-domain/plaid/webhook" \
  PLAID_ANDROID_PACKAGE_NAME="com.yourname.livecardtracker" \
  TOKEN_ENCRYPTION_KEY="$(openssl rand -base64 32)" \
  JWT_ACCESS_SECRET="$(openssl rand -base64 32)" \
  GOOGLE_CLIENT_IDS="your-web-client-id.apps.googleusercontent.com"
fly deploy
```

> **Free-tier tip:** `fly.toml.example` sets `min_machines_running = 0`, keeps `/health` free of database queries, and runs the worker in disconnect-between-cycles mode (`WORKER_INTERVAL_SECONDS=900`) so serverless Postgres databases like Neon can auto-suspend between sync cycles.

---

## Development Commands

```bash
pnpm build       # Build @ret/shared and @ret/api
pnpm typecheck   # Typecheck all workspace packages
pnpm test        # Run all Vitest unit test suites
pnpm db:up       # Start local PostgreSQL container
pnpm db:down     # Stop local PostgreSQL container
pnpm db:migrate  # Run Prisma migrations against local DB
```

---

## Roadmap & Contributions

Planned features and great places to contribute:

- [ ] **Android Home Screen Widget** — Glanceable usage bars right on the home screen.
- [ ] **Bank Reconnection Flow** — Handle Plaid `ITEM_LOGIN_REQUIRED` via Plaid Link update mode in the mobile app.
- [ ] **Card Network Picker** — Manual fallback when Plaid's `official_name` does not identify Visa / Mastercard / Amex / Discover.
- [ ] **Configurable Plaid Country / Currency** — Allow non-US Plaid regions and currencies via configuration.
- [ ] **Mobile Unit & Component Tests** — Add automated test coverage for `apps/mobile`.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`SECURITY.md`](SECURITY.md) before opening a pull request.

## License

MIT — see [`LICENSE`](LICENSE).
