import { describe, expect, it } from 'vitest';
import { checkDeep, checkShallow, statusCodeFor } from './health';

const deps = {
  up: {
    pingDatabase: () => Promise.resolve([{ 1: 1 }]),
    uptimeSeconds: () => 42.7,
    version: 'abc123',
  },
  down: {
    pingDatabase: () => Promise.reject(new Error('could not connect to server')),
    uptimeSeconds: () => 42.7,
    version: 'abc123',
  },
};

describe('checkDeep — database responding', () => {
  it('returns ok', async () => {
    const report = await checkDeep(deps.up);
    expect(report.status).toBe('ok');
    expect(report.database).toBe('up');
  });

  it('rounds uptime', async () => {
    expect((await checkDeep(deps.up)).uptimeSeconds).toBe(43);
  });

  it('includes version so we can tell which deploy is serving', async () => {
    expect((await checkDeep(deps.up)).version).toBe('abc123');
  });
});

describe('checkDeep — database down', () => {
  it('returns degraded, not ok', async () => {
    // Key point: a process answering HTTP that cannot reach the database is
    // worse than one not answering at all — it accepts traffic and fails.
    const report = await checkDeep(deps.down);
    expect(report.status).toBe('degraded');
    expect(report.database).toBe('down');
  });

  it('does not leak database error details in the response', async () => {
    const report = await checkDeep(deps.down);
    expect(JSON.stringify(report)).not.toMatch(/could not connect/);
  });

  it('does not propagate exceptions — health check must never crash', async () => {
    await expect(checkDeep(deps.down)).resolves.toBeDefined();
  });

  it('handles non-Error throws from ping', async () => {
    const report = await checkDeep({
      ...deps.down,
      pingDatabase: () => {
        throw 'bare string thrown as error';
      },
    });
    expect(report.status).toBe('degraded');
  });
});

describe('statusCodeFor', () => {
  it('returns 200 when ok and 503 when degraded', async () => {
    expect(statusCodeFor(await checkDeep(deps.up))).toBe(200);
    expect(statusCodeFor(await checkDeep(deps.down))).toBe(503);
  });
});

describe('report contains only safe fields', () => {
  it('exposes no hosts, credentials, or infrastructure names', async () => {
    const report = await checkDeep(deps.up);
    expect(Object.keys(report).sort()).toEqual([
      'database',
      'status',
      'uptimeSeconds',
      'version',
    ]);
  });
});

describe('checkShallow — what Fly polls', () => {
  it('is synchronous — cannot wait on a database', () => {
    // The whole reason for the split: Fly polls this every 15 seconds, and
    // querying Postgres would keep Neon awake 24/7, consuming more compute on
    // its own than the entire rest of the app.
    //
    // Being synchronous is the real guarantee: a function that doesn't return
    // a Promise cannot call the database. It doesn't even accept `pingDatabase`,
    // so the type system enforces it too.
    const report = checkShallow({ uptimeSeconds: () => 10, version: 'abc' });
    expect(report).not.toBeInstanceOf(Promise);
    expect(report.status).toBe('ok');
  });

  it('does not report database status because it does not check it', () => {
    const report = checkShallow({ uptimeSeconds: () => 1, version: 'v' });
    expect('database' in report).toBe(false);
  });

  it('is always ok as long as the process responds', () => {
    expect(checkShallow({ uptimeSeconds: () => 1, version: 'v' }).status).toBe('ok');
  });

  it('includes uptime and version', () => {
    const report = checkShallow({ uptimeSeconds: () => 42.7, version: 'abc123' });
    expect(report.uptimeSeconds).toBe(43);
    expect(report.version).toBe('abc123');
  });

  it('exposes nothing about infrastructure', () => {
    const report = checkShallow({ uptimeSeconds: () => 1, version: 'v' });
    expect(Object.keys(report).sort()).toEqual(['status', 'uptimeSeconds', 'version']);
  });

  it('statusCodeFor returns 200 for shallow reports', () => {
    expect(statusCodeFor(checkShallow({ uptimeSeconds: () => 1, version: 'v' }))).toBe(200);
  });
});
