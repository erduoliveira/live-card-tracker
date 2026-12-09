# Contributing to Live Card Tracker

Thank you for considering contributing to **Live Card Tracker**!

## Language & Style

- **Everything in this repository is in English**: code, comments, tests, documentation, commit messages, issues, and pull requests.
- Follow the existing TypeScript strictness (`strict: true`) across all packages.
- Keep commits focused and descriptive.

## Key Architectural Invariants

Before changing core logic, review [`CLAUDE.md`](CLAUDE.md) for non-obvious design decisions and Plaid/Expo pitfalls. In particular:

1. **Money is always integer cents (`BigInt` in Postgres, `Cents` branded `number` in TypeScript).** Never use floating-point dollars for balances or limit math.
2. **All derived card metrics are computed server-side** (used amount, effective limit, remaining credit, usage tags) so the app and future widgets never disagree. The only exception is the live preview while editing "Your limit", which reuses the same pure functions from `@ret/shared`.
3. **Integer threshold math** (`used * 100 >= limit * 90`) avoids floating-point boundary bugs.
4. **Never commit secrets or personal config** (`.env`, `fly.toml`, `.keystore`, `.jks`, personal OAuth client IDs, or personal domains).

## Development Workflow

1. Fork the repository and create a feature branch:
   ```bash
   git checkout -b feat/your-feature
   ```
2. Install dependencies and start local PostgreSQL:
   ```bash
   pnpm install
   pnpm db:up
   ```
3. Make your changes and add or update unit tests.
4. Run all checks before opening a PR:
   ```bash
   pnpm --filter @ret/api prisma:generate
   pnpm build
   pnpm typecheck
   pnpm test
   ```
5. Open a Pull Request describing **what** changed, **why**, and how you verified it.
