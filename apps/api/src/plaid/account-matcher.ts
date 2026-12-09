/**
 * Recognizing the same card after a re-link.
 *
 * Plaid's `account_id` is NOT stable: when the user reconnects their bank
 * (because their password changed or consent expired), the same account can
 * come back with a different id. If matching fails, the card shows up twice on
 * the home screen — the most visible bug this app could have, and the one that
 * makes users lose trust in the numbers.
 *
 * Three criteria, from strongest to weakest. Pure functions only.
 */

export interface ExistingAccount {
  readonly id: string;
  readonly plaidAccountId: string;
  readonly persistentAccountId: string | null;
  readonly mask: string | null;
  readonly subtype: string | null;
}

export interface IncomingAccount {
  readonly plaidAccountId: string;
  readonly persistentAccountId: string | null;
  readonly mask: string | null;
  readonly subtype: string | null;
}

export type MatchStrategy = 'persistent_id' | 'account_id' | 'mask_and_subtype';

export interface AccountMatch {
  readonly existing: ExistingAccount;
  readonly strategy: MatchStrategy;
}

/**
 * Finds the existing account that corresponds to the incoming one.
 *
 * The order is deliberate:
 *  1. `persistent_account_id` — designed by Plaid specifically for this, and
 *     survives re-linking. When present on both sides, it is definitive.
 *  2. `account_id` — handles the normal path where nothing changed.
 *  3. `mask` + `subtype` — last resort, for banks that do not send a persistent
 *     id. Only matches if the mask is unique among the item's accounts: two
 *     cards with the same last four digits at the same bank (primary and
 *     authorized user) are ambiguous, and in that case it is better not to
 *     match than to match the wrong card.
 */
export function matchExistingAccount(
  existing: readonly ExistingAccount[],
  incoming: IncomingAccount,
): AccountMatch | null {
  if (incoming.persistentAccountId !== null) {
    const byPersistent = existing.find(
      (candidate) => candidate.persistentAccountId === incoming.persistentAccountId,
    );
    if (byPersistent !== undefined) {
      return { existing: byPersistent, strategy: 'persistent_id' };
    }
  }

  const byAccountId = existing.find(
    (candidate) => candidate.plaidAccountId === incoming.plaidAccountId,
  );
  if (byAccountId !== undefined) {
    return { existing: byAccountId, strategy: 'account_id' };
  }

  if (incoming.mask !== null) {
    const byMask = existing.filter(
      (candidate) =>
        candidate.mask === incoming.mask && candidate.subtype === incoming.subtype,
    );
    // Ambiguous is worse than not found: a wrong match moves transactions from
    // one card to another, and nobody notices.
    if (byMask.length === 1) {
      return { existing: byMask[0] as ExistingAccount, strategy: 'mask_and_subtype' };
    }
  }

  return null;
}

export interface ReconcileResult<T extends IncomingAccount> {
  /** Accounts that already exist: update. */
  readonly updates: readonly { readonly match: AccountMatch; readonly incoming: T }[];
  /** New accounts: insert. */
  readonly inserts: readonly T[];
  /**
   * Accounts we have that were not returned in this read. They are not deleted:
   * Plaid omits closed accounts, but also omits accounts the user unchecked in
   * Link, and deleting would wipe out transaction history along with them.
   */
  readonly missing: readonly ExistingAccount[];
}

/** Splits incoming accounts into inserts, updates, and missing accounts. */
export function reconcileAccounts<T extends IncomingAccount>(
  existing: readonly ExistingAccount[],
  incoming: readonly T[],
): ReconcileResult<T> {
  const updates: { match: AccountMatch; incoming: T }[] = [];
  const inserts: T[] = [];
  const matchedIds = new Set<string>();

  for (const candidate of incoming) {
    // An already-matched account is removed from the pool so two incoming
    // accounts cannot claim the same row.
    const pool = existing.filter((e) => !matchedIds.has(e.id));
    const match = matchExistingAccount(pool, candidate);
    if (match === null) {
      inserts.push(candidate);
    } else {
      matchedIds.add(match.existing.id);
      updates.push({ match, incoming: candidate });
    }
  }

  return {
    updates,
    inserts,
    missing: existing.filter((e) => !matchedIds.has(e.id)),
  };
}
