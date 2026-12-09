import { describe, expect, it } from 'vitest';
import {
  type ExistingAccount,
  type IncomingAccount,
  matchExistingAccount,
  reconcileAccounts,
} from './account-matcher';

function existing(over: Partial<ExistingAccount> = {}): ExistingAccount {
  return {
    id: 'row-1',
    plaidAccountId: 'acc_old',
    persistentAccountId: 'pers_1',
    mask: '4417',
    subtype: 'credit card',
    ...over,
  };
}

function incoming(over: Partial<IncomingAccount> = {}): IncomingAccount {
  return {
    plaidAccountId: 'acc_new',
    persistentAccountId: 'pers_1',
    mask: '4417',
    subtype: 'credit card',
    ...over,
  };
}

describe('matchExistingAccount — persistent_account_id', () => {
  it('matches by persistent id even when account_id differs — the re-link case', () => {
    const match = matchExistingAccount([existing()], incoming());
    expect(match?.strategy).toBe('persistent_id');
    expect(match?.existing.id).toBe('row-1');
  });

  it('persistent id wins over account_id when both exist and disagree', () => {
    const rows = [
      existing({ id: 'row-persistent', persistentAccountId: 'pers_1', plaidAccountId: 'other' }),
      existing({ id: 'row-same-id', persistentAccountId: 'pers_other', plaidAccountId: 'acc_new' }),
    ];
    const match = matchExistingAccount(rows, incoming());
    expect(match?.existing.id).toBe('row-persistent');
    expect(match?.strategy).toBe('persistent_id');
  });
});

describe('matchExistingAccount — account_id', () => {
  it('matches by account_id on the normal path', () => {
    const match = matchExistingAccount(
      [existing({ plaidAccountId: 'acc_new', persistentAccountId: null })],
      incoming({ persistentAccountId: null }),
    );
    expect(match?.strategy).toBe('account_id');
  });

  it('falls back to account_id when persistent id finds no match', () => {
    const match = matchExistingAccount(
      [existing({ plaidAccountId: 'acc_new', persistentAccountId: null })],
      incoming({ persistentAccountId: 'pers_new' }),
    );
    expect(match?.strategy).toBe('account_id');
  });
});

describe('matchExistingAccount — mask + subtype, the last resort', () => {
  it('matches by mask when the bank does not send a persistent id', () => {
    const match = matchExistingAccount(
      [existing({ plaidAccountId: 'acc_old', persistentAccountId: null })],
      incoming({ persistentAccountId: null }),
    );
    expect(match?.strategy).toBe('mask_and_subtype');
  });

  it('ambiguous mask does NOT match — a wrong match moves transactions between cards', () => {
    // Primary and authorized-user cards with the same last four digits: two cards, same mask.
    const rows = [
      existing({ id: 'a', plaidAccountId: 'acc_a', persistentAccountId: null, mask: '4417' }),
      existing({ id: 'b', plaidAccountId: 'acc_b', persistentAccountId: null, mask: '4417' }),
    ];
    expect(matchExistingAccount(rows, incoming({ persistentAccountId: null }))).toBeNull();
  });

  it('different subtype does not match even with the same mask', () => {
    const match = matchExistingAccount(
      [existing({ plaidAccountId: 'x', persistentAccountId: null, subtype: 'paypal' })],
      incoming({ persistentAccountId: null, subtype: 'credit card' }),
    );
    expect(match).toBeNull();
  });

  it('does not match by mask when mask is missing', () => {
    const match = matchExistingAccount(
      [existing({ plaidAccountId: 'x', persistentAccountId: null, mask: null })],
      incoming({ persistentAccountId: null, mask: null }),
    );
    expect(match).toBeNull();
  });
});

describe('matchExistingAccount — no match', () => {
  it('empty list returns null', () => {
    expect(matchExistingAccount([], incoming())).toBeNull();
  });

  it('genuinely new card returns null', () => {
    const match = matchExistingAccount(
      [existing({ persistentAccountId: 'pers_other', plaidAccountId: 'acc_other', mask: '9999' })],
      incoming({ persistentAccountId: 'pers_new', plaidAccountId: 'acc_new', mask: '1111' }),
    );
    expect(match).toBeNull();
  });
});

describe('reconcileAccounts', () => {
  it('separates inserts from updates', () => {
    const rows = [existing({ id: 'row-1', persistentAccountId: 'pers_1' })];
    const result = reconcileAccounts(rows, [
      incoming({ persistentAccountId: 'pers_1' }),
      incoming({ persistentAccountId: 'pers_2', plaidAccountId: 'acc_2', mask: '2093' }),
    ]);
    expect(result.updates).toHaveLength(1);
    expect(result.updates[0]?.match.existing.id).toBe('row-1');
    expect(result.inserts).toHaveLength(1);
    expect(result.inserts[0]?.persistentAccountId).toBe('pers_2');
    expect(result.missing).toHaveLength(0);
  });

  it('two incoming accounts cannot claim the same row', () => {
    // Without the guard, both would match by mask on the same row and one
    // would overwrite the other.
    const rows = [existing({ id: 'row-1', persistentAccountId: null, mask: '4417' })];
    const result = reconcileAccounts(rows, [
      incoming({ plaidAccountId: 'a', persistentAccountId: null, mask: '4417' }),
      incoming({ plaidAccountId: 'b', persistentAccountId: null, mask: '4417' }),
    ]);
    expect(result.updates).toHaveLength(1);
    expect(result.inserts).toHaveLength(1);
  });

  it('omitted account lands in missing rather than being deleted', () => {
    // Plaid omits closed accounts, but also omits accounts the user unchecked
    // in Link. Deleting would wipe out transaction history along with it.
    const rows = [
      existing({ id: 'row-1', persistentAccountId: 'pers_1' }),
      existing({ id: 'row-2', persistentAccountId: 'pers_2', plaidAccountId: 'acc_2' }),
    ];
    const result = reconcileAccounts(rows, [incoming({ persistentAccountId: 'pers_1' })]);
    expect(result.missing.map((m) => m.id)).toEqual(['row-2']);
  });

  it('first connection: everything is an insert', () => {
    const result = reconcileAccounts(
      [],
      [incoming(), incoming({ plaidAccountId: 'b', persistentAccountId: 'p2', mask: '1' })],
    );
    expect(result.inserts).toHaveLength(2);
    expect(result.updates).toHaveLength(0);
  });

  it('empty read deletes nothing, only reports missing', () => {
    const rows = [existing()];
    const result = reconcileAccounts(rows, []);
    expect(result.inserts).toHaveLength(0);
    expect(result.updates).toHaveLength(0);
    expect(result.missing).toHaveLength(1);
  });

  it('re-linking the 4 cards from the design duplicates none of them', () => {
    const rows = [
      existing({ id: 'r1', persistentAccountId: 'p1', plaidAccountId: 'v1', mask: '4417' }),
      existing({ id: 'r2', persistentAccountId: 'p2', plaidAccountId: 'v2', mask: '2093' }),
      existing({ id: 'r3', persistentAccountId: 'p3', plaidAccountId: 'v3', mask: '7731' }),
      existing({ id: 'r4', persistentAccountId: 'p4', plaidAccountId: 'v4', mask: '1008' }),
    ];
    // Reconnection: all account_ids changed, persistent ids did not.
    const result = reconcileAccounts(rows, [
      incoming({ persistentAccountId: 'p1', plaidAccountId: 'new1', mask: '4417' }),
      incoming({ persistentAccountId: 'p2', plaidAccountId: 'new2', mask: '2093' }),
      incoming({ persistentAccountId: 'p3', plaidAccountId: 'new3', mask: '7731' }),
      incoming({ persistentAccountId: 'p4', plaidAccountId: 'new4', mask: '1008' }),
    ]);
    expect(result.inserts).toHaveLength(0);
    expect(result.updates).toHaveLength(4);
    expect(result.missing).toHaveLength(0);
    expect(result.updates.every((u) => u.match.strategy === 'persistent_id')).toBe(true);
  });
});
