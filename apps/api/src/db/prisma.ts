import { PrismaClient } from '@prisma/client';
import { normalizeRuntimeUrl } from './connection-url';

/**
 * Singleton Prisma client.
 *
 * In dev, hot-reload re-instantiates the module, and without caching on
 * `globalThis` every reload would open a new pool until Postgres rejects connections.
 *
 * The URL is the pooled one (`DATABASE_URL_POOLED`), normalized — the schema
 * also points to it, but passing it explicitly here lets us append
 * `pgbouncer=true` without requiring the `.env` string to already include it.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function create(): PrismaClient {
  const raw = process.env['DATABASE_URL_POOLED'] ?? process.env['DATABASE_URL'];
  const log: ('warn' | 'error')[] =
    process.env['NODE_ENV'] === 'development' ? ['warn', 'error'] : ['error'];

  if (raw === undefined || raw === '') {
    // Let Prisma fail with its own error message, which is better than ours.
    return new PrismaClient({ log });
  }

  return new PrismaClient({ log, datasourceUrl: normalizeRuntimeUrl(raw).url });
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? create();

if (process.env['NODE_ENV'] !== 'production') {
  globalForPrisma.prisma = prisma;
}
