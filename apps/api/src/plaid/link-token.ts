/**
 * Building the `/link/token/create` request.
 *
 * Kept separate from the API call because what matters here is the decision,
 * not the I/O: which products we request, which account filter to apply, and
 * when `redirect_uri` is included. Getting this wrong is costly and silent — a
 * missing `redirect_uri` only fails on OAuth banks, which happen to be the
 * largest ones.
 */

import type { Env } from '../config/env';

export const CLIENT_NAME = 'Live Card Tracker';

/** US app, US institutions, bank login screen in English. */
export const LINK_LANGUAGE = 'en';

export interface LinkTokenPlan {
  readonly client_name: string;
  readonly language: string;
  readonly country_codes: readonly ['US'];
  readonly user: { readonly client_user_id: string };
  /** `transactions` includes balances for free — that is all the app needs. */
  readonly products?: readonly ['transactions'];
  readonly webhook?: string;
  readonly redirect_uri?: string;
  readonly android_package_name?: string;
  /** Only credit cards appear in Link, so other accounts are not even offered. */
  readonly account_filters: {
    readonly credit: { readonly account_subtypes: readonly ['credit card'] };
  };
  /** Present only in update mode: reconnecting an existing item. */
  readonly access_token?: string;
}

export interface LinkTokenOptions {
  readonly userId: string;
  /**
   * In update mode, the token of the item being reconnected. In this mode
   * Plaid forbids sending `products`, because products were already consented.
   */
  readonly accessToken?: string | null;
  /**
   * Where Link will open. Defaults to web, which is the case for the internal page.
   *
   * Determines which of the two OAuth fields is sent — and only one may be sent.
   */
  readonly platform?: 'web' | 'ios' | 'android' | null;
}

type LinkEnv = Pick<
  Env,
  'PLAID_WEBHOOK_URL' | 'PLAID_REDIRECT_URI' | 'PLAID_ANDROID_PACKAGE_NAME'
>;

/**
 * Builds the request payload. Pure function: takes env and options and returns
 * the object — every combination can be tested without calling Plaid.
 */
export function planLinkToken(env: LinkEnv, options: LinkTokenOptions): LinkTokenPlan {
  const updateMode = options.accessToken !== null && options.accessToken !== undefined;

  const plan: Record<string, unknown> = {
    client_name: CLIENT_NAME,
    language: LINK_LANGUAGE,
    country_codes: ['US'],
    user: { client_user_id: options.userId },
    account_filters: { credit: { account_subtypes: ['credit card'] } },
  };

  // In update mode, sending `products` together with `access_token` is rejected by Plaid.
  if (updateMode) {
    plan['access_token'] = options.accessToken;
  } else {
    plan['products'] = ['transactions'];
  }

  if (env.PLAID_WEBHOOK_URL !== undefined) {
    plan['webhook'] = env.PLAID_WEBHOOK_URL;
  }

  // The two fields are MUTUALLY EXCLUSIVE. Plaid is explicit: when creating a
  // link_token for other platforms, `android_package_name` must be omitted and
  // `redirect_uri` used instead. Sending both returns INVALID_FIELD —
  // discovered in production, because the previous assumption ("the SDK ignores
  // what doesn't apply") was wrong and the test only asserted what we sent,
  // not what Plaid accepts.
  if (options.platform === 'android') {
    if (env.PLAID_ANDROID_PACKAGE_NAME !== undefined) {
      plan['android_package_name'] = env.PLAID_ANDROID_PACKAGE_NAME;
    }
  } else if (env.PLAID_REDIRECT_URI !== undefined) {
    plan['redirect_uri'] = env.PLAID_REDIRECT_URI;
  }

  return plan as unknown as LinkTokenPlan;
}

/**
 * What is missing to connect an OAuth bank on this platform. Empty = ready.
 * Used to warn at startup rather than discovering it when a user tries to
 * connect Chase.
 */
export function oauthReadinessProblems(
  env: LinkEnv,
  platform: 'web' | 'ios' | 'android',
): readonly string[] {
  const problems: string[] = [];
  if (platform !== 'android' && env.PLAID_REDIRECT_URI === undefined) {
    problems.push(
      `Missing PLAID_REDIRECT_URI: OAuth institutions (Chase, Capital One) will not connect on ${platform}`,
    );
  }
  if (platform === 'android' && env.PLAID_ANDROID_PACKAGE_NAME === undefined) {
    problems.push(
      'Missing PLAID_ANDROID_PACKAGE_NAME: OAuth institutions will not connect on Android',
    );
  }
  return problems;
}
