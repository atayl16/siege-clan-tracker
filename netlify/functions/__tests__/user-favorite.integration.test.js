import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { setupFetch } from '../../../src/__tests__/setupFetch';

/**
 * Saving a favorite against a real database: the real handler, a real session,
 * the table from 20270101000002 and its policies. Only RuneProfile is a
 * stand-in; nothing here reaches it.
 *
 * Needs the local Supabase stack (`supabase start`), and skips without it.
 */

const require = createRequire(import.meta.url);

function localStack() {
  try {
    const out = execFileSync('supabase', ['status', '-o', 'env'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const env = Object.fromEntries(
      out
        .split('\n')
        .map((line) => line.match(/^([A-Z_]+)="?([^"]*)"?$/))
        .filter(Boolean)
        .map((m) => [m[1], m[2]])
    );
    return env.API_URL && env.ANON_KEY && env.SERVICE_ROLE_KEY ? env : null;
  } catch {
    return null;
  }
}

const stack = localStack();
const CHARACTER = 990002; // made for this test, removed after it
const LOG = { tabs: [{ name: 'Bosses', pages: [{ name: 'Zulrah', items: [{ id: 12922, name: 'Tanzanite fang', quantity: 1 }] }] }] };

describe.skipIf(!stack)('user-favorite against a real database', () => {
  const realFetch = globalThis.fetch;
  const suffix = Date.now();
  let supabase;
  let handler;
  let owner;
  let other;

  async function makeUser(name) {
    const res = await setupFetch(`${stack.API_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: stack.ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${name}-${suffix}@example.com`, password: 'test-password-not-a-secret' }),
    });
    const session = await res.json();
    expect(session.access_token, JSON.stringify(session)).toBeTruthy();
    const { error } = await supabase.from('users').insert({
      id: session.user.id,
      username: `${name}-${suffix}`,
      password_hash: 'not-used-by-this-path',
      supabase_auth_id: session.user.id,
      is_admin: false,
    });
    expect(error).toBeNull();
    return { id: session.user.id, token: session.access_token };
  }

  const ask = (token, body) =>
    handler({ httpMethod: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }, {});

  const table = (token, init = {}, query = `?wom_id=eq.${CHARACTER}`) =>
    fetch(`${stack.API_URL}/rest/v1/member_favorites${query}`, {
      ...init,
      headers: {
        apikey: stack.ANON_KEY,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
    });

  const FANG = { womId: CHARACTER, pick: { kind: 'drop', itemId: 12922, source: 'Zulrah', kc: 88, date: '2024-05-17' } };

  beforeAll(async () => {
    globalThis.fetch = (url, init) =>
      String(url?.url ?? url).includes('runeprofile.com')
        ? Promise.resolve(new Response(JSON.stringify(LOG), { status: 200 }))
        : realFetch(url, init);
    process.env.SUPABASE_URL = stack.API_URL;
    process.env.SUPABASE_SERVICE_ROLE_KEY = stack.SERVICE_ROLE_KEY;

    const { createClient } = require('@supabase/supabase-js');
    supabase = createClient(stack.API_URL, stack.SERVICE_ROLE_KEY);
    ({ handler } = require('../user-favorite.cjs'));

    owner = await makeUser('picker');
    other = await makeUser('bystander');
    const { error } = await supabase
      .from('members')
      .insert({ wom_id: CHARACTER, name: 'Fav Tester', womrole: 'ruby', hidden: false });
    expect(error).toBeNull();
    const claim = await supabase.from('player_claims').insert({ user_id: owner.id, wom_id: CHARACTER });
    expect(claim.error).toBeNull();
  }, 30_000);

  beforeEach(async () => {
    const { error } = await supabase.from('member_favorites').delete().eq('wom_id', CHARACTER);
    expect(error).toBeNull();
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    if (!supabase) return;
    await supabase.from('player_claims').delete().eq('wom_id', CHARACTER);
    await supabase.from('members').delete().eq('wom_id', CHARACTER);
    for (const user of [owner, other]) if (user) await supabase.from('users').delete().eq('id', user.id);
  });

  it('saves one favorite per character, which a visitor can read with its member', async () => {
    const first = await ask(owner.token, { ...FANG, pick: { kind: 'drop', itemId: 12922 } });
    expect(first.statusCode, first.body).toBe(200);
    const res = await ask(owner.token, FANG);
    expect(res.statusCode, res.body).toBe(200);

    const rows = await (await table(null, {}, `?wom_id=eq.${CHARACTER}&select=*,members(name,womrole,hidden,left_date)`)).json();
    expect(rows).toEqual([
      expect.objectContaining({
        title: 'Tanzanite fang',
        source: 'Zulrah',
        kc: 88,
        date_by_member: true,
        members: { name: 'Fav Tester', womrole: 'ruby', hidden: false, left_date: null },
      }),
    ]);
    expect(Date.parse(rows[0].achieved_at)).toBe(Date.parse('2024-05-17T00:00:00Z'));
  });

  it("refuses someone else's character, and a caller who is not signed in", async () => {
    expect((await ask(other.token, FANG)).statusCode).toBe(404);
    expect((await ask('not-a-token', FANG)).statusCode).toBe(401);
    expect((await ask(owner.token, FANG)).statusCode).toBe(200);
    expect((await ask(other.token, { womId: CHARACTER, remove: true })).statusCode).toBe(404);
    expect(await (await table(null)).json()).toHaveLength(1);
  });

  it('removes it when its owner asks', async () => {
    expect((await ask(owner.token, FANG)).statusCode).toBe(200);
    expect((await ask(owner.token, { womId: CHARACTER, remove: true })).statusCode).toBe(200);
    expect(await (await table(null)).json()).toEqual([]);
  });

  it('lets nobody write the table from the browser', async () => {
    const row = { wom_id: CHARACTER, kind: 'drop', title: 'Made up' };
    expect((await table(owner.token, { method: 'POST', body: JSON.stringify(row) }, '')).status).toBe(403);
    expect((await ask(owner.token, FANG)).statusCode).toBe(200);
    expect((await table(owner.token, { method: 'PATCH', body: JSON.stringify({ title: 'Made up' }) })).status).toBe(403);
    expect((await table(owner.token, { method: 'DELETE' })).status).toBe(403);
    expect((await table(null, { method: 'DELETE' })).status).toBe(401);
  });

  it('goes when the character does', async () => {
    expect((await ask(owner.token, FANG)).statusCode).toBe(200);
    await supabase.from('player_claims').delete().eq('wom_id', CHARACTER);
    const { error } = await supabase.from('members').delete().eq('wom_id', CHARACTER);
    expect(error).toBeNull();
    const { data } = await supabase.from('member_favorites').select('wom_id').eq('wom_id', CHARACTER);
    expect(data).toEqual([]);
  });
});
