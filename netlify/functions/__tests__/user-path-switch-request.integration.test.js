import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { setupFetch } from '../../../src/__tests__/setupFetch';

/**
 * A rank path switch request against a real database: the real handler, a real
 * session, the table from 20270101000001 and its policies. Only Discord is a
 * stand-in; nothing here can reach it.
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
const CHARACTER = 990001; // made for this test, removed after it

describe.skipIf(!stack)('user-path-switch-request against a real database', () => {
  const realFetch = globalThis.fetch;
  const suffix = Date.now();
  let supabase;
  let handler;
  let owner;
  let other;
  let posts = [];
  let discordStatus = 200;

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
    fetch(`${stack.API_URL}/rest/v1/path_switch_requests${query}`, {
      ...init,
      headers: {
        apikey: stack.ANON_KEY,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
    });

  const clear = () => supabase.from('path_switch_requests').delete().eq('wom_id', CHARACTER);
  const SWITCH = { womId: CHARACTER, toPath: 'fighter', note: 'mostly bossing' };

  beforeAll(async () => {
    globalThis.fetch = (url, init) => {
      if (!String(url?.url ?? url).includes('discord.com')) return realFetch(url, init);
      posts.push({ url: String(url), message: JSON.parse(init.body) });
      return Promise.resolve(new Response(JSON.stringify({ id: 'msg-1' }), { status: discordStatus }));
    };
    process.env.SUPABASE_URL = stack.API_URL;
    process.env.SUPABASE_SERVICE_ROLE_KEY = stack.SERVICE_ROLE_KEY;
    process.env.DISCORD_BOT_TOKEN = 'not-a-real-token';
    process.env.DISCORD_STAFF_CHANNEL_ID = 'test-channel';

    const { createClient } = require('@supabase/supabase-js');
    supabase = createClient(stack.API_URL, stack.SERVICE_ROLE_KEY);
    ({ handler } = require('../user-path-switch-request.cjs'));

    owner = await makeUser('switcher');
    other = await makeUser('onlooker');
    const { error } = await supabase.from('members').insert({
      wom_id: CHARACTER,
      name: 'Switch Tester',
      womrole: 'ruby',
      current_lvl: 1950,
      current_xp: 65100000,
      first_xp: 40000000,
      ehb: 312,
    });
    expect(error).toBeNull();
    const claim = await supabase.from('player_claims').insert({ user_id: owner.id, wom_id: CHARACTER });
    expect(claim.error).toBeNull();
  }, 30_000);

  beforeEach(async () => {
    posts = [];
    discordStatus = 200;
    await clear();
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    delete process.env.DISCORD_BOT_TOKEN;
    delete process.env.DISCORD_STAFF_CHANNEL_ID;
    if (!supabase) return;
    await supabase.from('player_claims').delete().eq('wom_id', CHARACTER);
    await supabase.from('members').delete().eq('wom_id', CHARACTER);
    for (const user of [owner, other]) if (user) await supabase.from('users').delete().eq('id', user.id);
  });

  it('posts once, and only the member who asked can read the record', async () => {
    const res = await ask(owner.token, SWITCH);
    expect(res.statusCode, res.body).toBe(200);
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toContain('/channels/test-channel/messages');
    expect(posts[0].message.embeds[0].description).toContain('Switch to: **Leader** (312 EHB)');

    expect((await ask(owner.token, SWITCH)).statusCode).toBe(409);
    expect(posts).toHaveLength(1);

    const mine = await (await table(owner.token)).json();
    expect(mine).toEqual([
      expect.objectContaining({ wom_id: CHARACTER, to_path: 'fighter', user_id: owner.id, posted_at: expect.any(String) }),
    ]);
    expect(await (await table(other.token)).json()).toEqual([]);
    expect((await table(null)).status).toBe(401);
  });

  it('replaces a request from over a week ago', async () => {
    const asked = '2026-01-01T00:00:00.123456Z';
    const { error } = await supabase
      .from('path_switch_requests')
      .insert({ wom_id: CHARACTER, user_id: owner.id, to_path: 'fighter', requested_at: asked, posted_at: asked });
    expect(error).toBeNull();
    const res = await ask(owner.token, SWITCH);
    expect(res.statusCode, res.body).toBe(200);
    const rows = await (await table(owner.token)).json();
    expect(rows).toHaveLength(1);
    expect(Date.parse(rows[0].requested_at)).toBe(Date.parse(JSON.parse(res.body).request.requested_at));
  });

  it('keeps no record when Discord refuses the post', async () => {
    discordStatus = 403;
    expect((await ask(owner.token, SWITCH)).statusCode).toBe(502);
    expect(await (await table(owner.token)).json()).toEqual([]);
  });

  it("refuses someone else's character, and a caller who is not signed in", async () => {
    expect((await ask(other.token, SWITCH)).statusCode).toBe(404);
    expect((await ask('not-a-token', SWITCH)).statusCode).toBe(401);
    expect(posts).toHaveLength(0);
  });

  it('lets nobody write the table from the browser', async () => {
    const row = { wom_id: CHARACTER, user_id: owner.id, to_path: 'fighter' };
    const insert = await table(owner.token, { method: 'POST', body: JSON.stringify(row) }, '');
    expect(insert.status).toBe(403);
    expect((await ask(owner.token, SWITCH)).statusCode).toBe(200);
    const update = await table(owner.token, { method: 'PATCH', body: JSON.stringify({ requested_at: '2020-01-01' }) });
    expect(update.status).toBe(403);
    expect((await table(owner.token, { method: 'DELETE' })).status).toBe(403);
  });

  it('goes when the character does', async () => {
    expect((await ask(owner.token, SWITCH)).statusCode).toBe(200);
    await supabase.from('player_claims').delete().eq('wom_id', CHARACTER);
    const { error } = await supabase.from('members').delete().eq('wom_id', CHARACTER);
    expect(error).toBeNull();
    const { data } = await supabase.from('path_switch_requests').select('wom_id').eq('wom_id', CHARACTER);
    expect(data).toEqual([]);
  });
});
