import { describe, expect, it } from 'vitest';
import { describeUrl, normalizeRuntimeUrl } from './connection-url';

const DIRECT =
  'postgresql://u:p@ep-example-db.us-east-1.aws.neon.tech/neondb?sslmode=require';
const POOLER =
  'postgresql://u:p@ep-example-db-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require';

describe('normalizeRuntimeUrl — pooler URL', () => {
  const { url, added } = normalizeRuntimeUrl(POOLER);

  it('adds pgbouncer=true', () => {
    expect(url).toContain('pgbouncer=true');
    expect(added).toContain('pgbouncer=true');
  });

  it('adds an explicit connection limit', () => {
    expect(url).toContain('connection_limit=10');
    expect(added).toContain('connection_limit=10');
  });

  it('preserves existing query parameters', () => {
    expect(url).toContain('sslmode=require');
  });

  it('preserves host, database, and credentials', () => {
    const parsed = new URL(url);
    expect(parsed.hostname).toContain('-pooler.');
    expect(parsed.pathname).toBe('/neondb');
    expect(parsed.username).toBe('u');
    expect(parsed.password).toBe('p');
  });

  it('preserves channel_binding, which Neon includes by default', () => {
    const { url: out } = normalizeRuntimeUrl(`${POOLER}&channel_binding=require`);
    expect(out).toContain('channel_binding=require');
    expect(out).toContain('pgbouncer=true');
  });
});

describe('normalizeRuntimeUrl — direct connection', () => {
  it('leaves it untouched: pgbouncer=true would needlessly hurt performance here', () => {
    const { url, added } = normalizeRuntimeUrl(DIRECT);
    expect(url).toBe(DIRECT);
    expect(added).toEqual([]);
  });
});

describe('normalizeRuntimeUrl — does not overwrite explicit choices', () => {
  it('respects an existing pgbouncer setting', () => {
    const { url, added } = normalizeRuntimeUrl(`${POOLER}&pgbouncer=false`);
    expect(url).toContain('pgbouncer=false');
    expect(url).not.toContain('pgbouncer=true');
    expect(added).not.toContain('pgbouncer=true');
  });

  it('respects an existing connection_limit setting', () => {
    const { url, added } = normalizeRuntimeUrl(`${POOLER}&connection_limit=3`);
    expect(url).toContain('connection_limit=3');
    expect(added).toEqual(['pgbouncer=true']);
  });

  it('adds nothing to an already-complete URL', () => {
    const complete = `${POOLER}&pgbouncer=true&connection_limit=5`;
    const { url, added } = normalizeRuntimeUrl(complete);
    expect(added).toEqual([]);
    expect(url).toBe(complete);
  });
});

describe('normalizeRuntimeUrl — unusual input', () => {
  it('passes an unparseable URL through unchanged so Prisma gives the clear error', () => {
    const { url, added } = normalizeRuntimeUrl('not-a-url');
    expect(url).toBe('not-a-url');
    expect(added).toEqual([]);
  });

  it('passes an empty string through unchanged', () => {
    expect(normalizeRuntimeUrl('').url).toBe('');
  });

  it('leaves local Docker Postgres untouched', () => {
    const local = 'postgresql://ret:ret_local_dev@localhost:5433/ret?schema=public';
    expect(normalizeRuntimeUrl(local).url).toBe(local);
  });
});

describe('describeUrl — safe for logging', () => {
  it('shows host and database', () => {
    expect(describeUrl(POOLER)).toBe(
      'ep-example-db-pooler.us-east-1.aws.neon.tech/neondb',
    );
  });

  it('NEVER shows username or password', () => {
    const described = describeUrl(POOLER);
    expect(described).not.toContain('u:');
    expect(described).not.toContain('p@');
    expect(described).not.toContain('@');
  });

  it('does not throw on an unparseable URL', () => {
    expect(describeUrl('not-a-url')).toBe('(unparseable URL)');
  });
});
