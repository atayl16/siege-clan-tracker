// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

/**
 * Approving a claim when someone else gets the character first. The database
 * allows one owner per character (player_claims_one_owner); these cover what
 * staff see when it refuses. The rule itself is covered against a real
 * database in src/__tests__/redeem-claim-code.integration.test.js.
 */
const require = createRequire(import.meta.url);

let insertError; // what the database answers to the new claim
let claims;
let requestUpdates;

const from = (table) => {
  const builder = {
    select: () => builder,
    eq: () => builder,
    // The check before the insert: nobody owns the character yet.
    maybeSingle: async () => ({ data: null, error: null }),
    insert: async ([claim]) => {
      if (!insertError) claims.push(claim);
      return { error: insertError };
    },
    update: (values) => {
      requestUpdates.push({ table, values });
      return builder;
    },
    single: async () => ({ data: { id: 7, status: 'approved' }, error: null }),
  };
  return builder;
};

vi.stubEnv('SUPABASE_URL', 'http://localhost');
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test');
const clientPath = require.resolve('@supabase/supabase-js');
require.cache[clientPath] = { id: clientPath, filename: clientPath, loaded: true, exports: { createClient: () => ({ from }) } };
require('../utils/adminHelpers.cjs').validateAuth = async () => null;
const { handler } = require('../admin-process-claim-request.cjs');

const approve = async () => {
  const res = await handler({
    httpMethod: 'POST',
    headers: {},
    body: JSON.stringify({ requestId: 7, action: 'approved', userId: 'user-1', womId: 100 }),
  });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  insertError = null;
  claims = [];
  requestUpdates = [];
});
afterEach(() => vi.restoreAllMocks());

describe('approving a claim request', () => {
  it('creates the claim and marks the request approved', async () => {
    expect((await approve()).status).toBe(200);
    expect(claims).toEqual([{ user_id: 'user-1', wom_id: 100 }]);
    expect(requestUpdates).toHaveLength(1);
  });

  it('says the player is already claimed when someone else got there first', async () => {
    insertError = { code: '23505', message: 'duplicate key value violates unique constraint "player_claims_one_owner"' };
    expect(await approve()).toEqual({ status: 409, body: { error: 'That player has already been claimed' } });
    expect(requestUpdates).toEqual([]);
  });

  it('still reports any other database error as a failure', async () => {
    insertError = { code: '08006', message: 'connection failure' };
    expect((await approve()).status).toBe(500);
    expect(requestUpdates).toEqual([]);
  });
});
