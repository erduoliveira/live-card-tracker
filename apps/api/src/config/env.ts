import { z } from 'zod';

/**
 * Configuration validated at startup. The process refuses to boot with an
 * incomplete env — discovering that `TOKEN_ENCRYPTION_KEY` has the wrong
 * length on the first card connection is much worse than failing to start.
 */

/** The cipher key is AES-256: exactly 32 bytes, base64-encoded. */
const encryptionKey = z.string().refine(
  (value) => {
    try {
      return Buffer.from(value, 'base64').length === 32;
    } catch {
      return false;
    }
  },
  { message: 'TOKEN_ENCRYPTION_KEY must be 32 bytes in base64 (openssl rand -base64 32)' },
);

const httpsUrl = z
  .string()
  .refine((value) => /^https:\/\//.test(value), {
    message: 'must be an https URL',
  });

/**
 * A blank key in `.env` means "not configured", not "empty value" — that's how
 * placeholders are written everywhere. Without this, an empty
 * `PLAID_WEBHOOK_URL=` crashes startup with a validation error instead of
 * simply leaving webhooks unconfigured.
 */
function blankAsAbsent<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), schema.optional());
}

export const envSchema = z.object({
  /**
   * DIRECT connection (host without `-pooler`). Used by migrations and any
   * standalone CLI tool — `prisma migrate` does not work through PgBouncer.
   */
  DATABASE_URL: z.string().min(1),
  /**
   * POOLED connection (host with `-pooler`). Used at runtime. Optional: without
   * it the app falls back to the direct URL, which works locally but exhausts
   * Neon's connection limit when multiple Fly machines run.
   */
  DATABASE_URL_POOLED: blankAsAbsent(z.string().min(1)),

  PLAID_CLIENT_ID: z.string().min(1),
  PLAID_SECRET: z.string().min(1),
  PLAID_ENV: z.enum(['sandbox', 'production']).default('sandbox'),

  /** Plaid only accepts https here; in dev that means a tunnel. */
  PLAID_WEBHOOK_URL: blankAsAbsent(httpsUrl),
  /** Required for OAuth institutions. Without it, Chase and similar banks won't connect. */
  PLAID_REDIRECT_URI: blankAsAbsent(httpsUrl),
  PLAID_ANDROID_PACKAGE_NAME: blankAsAbsent(z.string().min(1)),

  TOKEN_ENCRYPTION_KEY: encryptionKey,

  /**
   * Comma-separated Google client IDs accepted as audiences: web for now,
   * Android once the keystore exists. When empty, the verifier rejects ALL
   * logins — fail closed, because accepting any audience would accept tokens
   * from any app in the world.
   */
  GOOGLE_CLIENT_IDS: blankAsAbsent(z.string().min(1)),
  /** Signs our access tokens. At least 32 bytes. */
  JWT_ACCESS_SECRET: z.string().min(32),

  /**
   * What this deployment declares itself to be. The environment guard checks
   * this against PLAID_ENV and the database host, refusing to start on mismatch.
   */
  APP_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  /**
   * Substring the database host must contain — Neon's endpoint is unique per
   * branch, so this pins the deployment to the right branch. Blank in local
   * dev where Postgres runs in Docker.
   */
  EXPECTED_DATABASE_HOST: blankAsAbsent(z.string().min(3)),

  /**
   * Interval between worker cycles, in seconds.
   *
   * Not just a preference: Neon only suspends the database after 5 minutes
   * idle, so every cycle costs ~5 min of compute no matter how brief the work
   * is. At 900s (15 min), the database stays awake ~33% of the time; at 1800s,
   * ~17%. The free tier allows 100 CU-hours/month.
   */
  WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  /**
   * How often to sync every item regardless of webhooks. A safety net for
   * whatever Plaid never told us about; at 6h a missed webhook meant hours of
   * a stale bar. It only runs inside a worker cycle, so it costs no extra
   * database wake-ups.
   */
  RECONCILE_INTERVAL_SECONDS: z.coerce.number().int().min(600).default(60 * 60),

  PORT: z.coerce.number().int().positive().max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type Env = z.infer<typeof envSchema>;

export interface EnvProblem {
  readonly path: string;
  readonly message: string;
}

export type EnvResult =
  | { readonly ok: true; readonly env: Env }
  | { readonly ok: false; readonly problems: readonly EnvProblem[] };

/** Validates without throwing — lets the caller decide how to report errors. */
export function parseEnv(source: Record<string, string | undefined>): EnvResult {
  const result = envSchema.safeParse(source);
  if (result.success) return { ok: true, env: result.data };
  return {
    ok: false,
    problems: result.error.issues.map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    })),
  };
}

/**
 * Validates and throws with all problems at once. Fixing one variable per
 * restart is a slow way to discover four were missing.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = parseEnv(source);
  if (result.ok) return result.env;
  const lines = result.problems.map((p) => `  - ${p.path}: ${p.message}`).join('\n');
  throw new Error(`Invalid configuration:\n${lines}`);
}
