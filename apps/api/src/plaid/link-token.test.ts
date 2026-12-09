import { describe, expect, it } from 'vitest';
import { CLIENT_NAME, oauthReadinessProblems, planLinkToken } from './link-token';

const FULL = {
  PLAID_WEBHOOK_URL: 'https://api.example.com/plaid/webhook',
  PLAID_REDIRECT_URI: 'https://api.example.com/plaid/oauth',
  PLAID_ANDROID_PACKAGE_NAME: 'com.example.limits',
};

const BARE = {
  PLAID_WEBHOOK_URL: undefined,
  PLAID_REDIRECT_URI: undefined,
  PLAID_ANDROID_PACKAGE_NAME: undefined,
};

describe('planLinkToken — basics', () => {
  const plan = planLinkToken(FULL, { userId: 'user-1' });

  it('identifies the app and the user', () => {
    expect(plan.client_name).toBe(CLIENT_NAME);
    expect(plan.user.client_user_id).toBe('user-1');
  });

  it('requests only transactions — balances come for free with it', () => {
    expect(plan.products).toEqual(['transactions']);
  });

  it('does not request liabilities', () => {
    // Project decision: the core focus is current usage, not statements.
    expect(JSON.stringify(plan)).not.toContain('liabilities');
  });

  it('targets the United States', () => {
    expect(plan.country_codes).toEqual(['US']);
  });

  it('filters Link to credit cards only', () => {
    expect(plan.account_filters).toEqual({
      credit: { account_subtypes: ['credit card'] },
    });
  });

  it('includes the webhook when configured', () => {
    expect(plan.webhook).toBe(FULL.PLAID_WEBHOOK_URL);
  });
});

describe('planLinkToken — update mode (reconnection)', () => {
  const plan = planLinkToken(FULL, { userId: 'user-1', accessToken: 'access-abc' });

  it('sends the access_token of the item to reconnect', () => {
    expect(plan.access_token).toBe('access-abc');
  });

  it('does NOT send products — Plaid rejects both together', () => {
    expect(plan.products).toBeUndefined();
    expect('products' in plan).toBe(false);
  });

  it('treats null accessToken as creation, not update', () => {
    const create = planLinkToken(FULL, { userId: 'user-1', accessToken: null });
    expect(create.products).toEqual(['transactions']);
    expect('access_token' in create).toBe(false);
  });
});

describe('planLinkToken — OAuth by platform', () => {
  it('iOS sends redirect_uri and omits package name', () => {
    const plan = planLinkToken(FULL, { userId: 'u', platform: 'ios' });
    expect(plan.redirect_uri).toBe(FULL.PLAID_REDIRECT_URI);
    expect('android_package_name' in plan).toBe(false);
  });

  it('Android sends package name and omits redirect_uri', () => {
    const plan = planLinkToken(FULL, { userId: 'u', platform: 'android' });
    expect(plan.android_package_name).toBe(FULL.PLAID_ANDROID_PACKAGE_NAME);
    expect('redirect_uri' in plan).toBe(false);
  });

  it('NEVER sends both together — Plaid returns INVALID_FIELD', () => {
    // Discovered in production. Plaid docs are explicit: when creating a
    // link_token for other platforms, android_package_name must be omitted
    // and redirect_uri used instead.
    for (const platform of ['web', 'ios', 'android', undefined] as const) {
      const plan = planLinkToken(FULL, { userId: 'u', ...(platform ? { platform } : {}) });
      const both = 'redirect_uri' in plan && 'android_package_name' in plan;
      expect(both).toBe(false);
    }
  });

  it('defaults to web and sends redirect_uri when platform is omitted', () => {
    const plan = planLinkToken(FULL, { userId: 'u' });
    expect(plan.redirect_uri).toBe(FULL.PLAID_REDIRECT_URI);
    expect('android_package_name' in plan).toBe(false);
  });

  it('web sends redirect_uri, just like iOS', () => {
    const plan = planLinkToken(FULL, { userId: 'u', platform: 'web' });
    expect(plan.redirect_uri).toBe(FULL.PLAID_REDIRECT_URI);
    expect('android_package_name' in plan).toBe(false);
  });
});

describe('planLinkToken — incomplete env does not invent fields', () => {
  const plan = planLinkToken(BARE, { userId: 'u' });

  it('omits keys instead of setting them to undefined', () => {
    // Setting `webhook: undefined` would serialize as absent anyway,
    // but having the key present confuses anyone reading request logs.
    expect('webhook' in plan).toBe(false);
    expect('redirect_uri' in plan).toBe(false);
    expect('android_package_name' in plan).toBe(false);
  });

  it('keeps the essential fields', () => {
    expect(plan.client_name).toBe(CLIENT_NAME);
    expect(plan.products).toEqual(['transactions']);
    expect(plan.account_filters.credit.account_subtypes).toEqual(['credit card']);
  });
});

describe('oauthReadinessProblems — warn at boot, not when the user tries to connect', () => {
  it('complete env has no problems', () => {
    expect(oauthReadinessProblems(FULL, 'web')).toEqual([]);
    expect(oauthReadinessProblems(FULL, 'ios')).toEqual([]);
    expect(oauthReadinessProblems(FULL, 'android')).toEqual([]);
  });

  it('warns for iOS and web without redirect_uri, naming the symptom', () => {
    for (const platform of ['ios', 'web'] as const) {
      const problems = oauthReadinessProblems(BARE, platform);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/PLAID_REDIRECT_URI/);
      expect(problems[0]).toMatch(/Chase/);
    }
  });

  it('warns for Android without package name', () => {
    const problems = oauthReadinessProblems(BARE, 'android');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/PLAID_ANDROID_PACKAGE_NAME/);
  });

  it('one platform problem does not leak into another', () => {
    const onlyIos = { ...BARE, PLAID_REDIRECT_URI: FULL.PLAID_REDIRECT_URI };
    expect(oauthReadinessProblems(onlyIos, 'ios')).toEqual([]);
    expect(oauthReadinessProblems(onlyIos, 'android')).toHaveLength(1);
  });
});
