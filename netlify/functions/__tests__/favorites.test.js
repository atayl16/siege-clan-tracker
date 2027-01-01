import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { saveFavorite, removeFavorite, FavoriteError } = require('../utils/favorites.cjs');

const NOW = Date.parse('2027-01-10T12:00:00Z');

/** A stand-in for the service-role client. Filters apply for real. */
function fakeSupabase(tables) {
  const from = (table) => {
    const q = { filters: [], or: null, op: 'select', values: null };
    const matches = () => {
      const ids = q.or ? [...q.or.matchAll(/\.eq\.([^,]+)/g)].map((m) => m[1]) : null;
      return tables[table].filter(
        (r) =>
          (!ids || ids.includes(r.id) || ids.includes(r.supabase_auth_id)) &&
          q.filters.every(([col, val]) => r[col] === val)
      );
    };
    const run = () => {
      const rows = matches();
      if (q.op === 'delete') tables[table] = tables[table].filter((r) => !rows.includes(r));
      if (q.op === 'upsert') {
        tables[table] = [...tables[table].filter((r) => r.wom_id !== q.values.wom_id), q.values];
        return { data: [q.values], error: null };
      }
      return { data: rows, error: null };
    };
    const one = async () => ({ error: null, data: run().data[0] ?? null });
    const builder = {
      select: () => builder,
      eq(col, val) { q.filters.push([col, val]); return builder; },
      or(expr) { q.or = expr; return builder; },
      limit: () => builder,
      upsert(values) { q.op = 'upsert'; q.values = values; return builder; },
      delete() { q.op = 'delete'; return builder; },
      maybeSingle: one,
      single: one,
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  };
  return { from };
}

const world = (over = {}) => ({
  users: [{ id: 'user-1', supabase_auth_id: 'auth-1', username: 'test_user' }],
  members: [{ wom_id: 7, name: 'Test Main', left_date: null, claimed_by: null }],
  player_claims: [{ wom_id: 7, user_id: 'user-1' }],
  member_favorites: [],
  ...over,
});

const BOW = 20997;
const WHIP = 4151;
const AT = '2026-11-22 18:04:09.331207';
const page = (name, ...items) => ({ name, items: items.map(([id, itemName, quantity]) => ({ id, name: itemName, quantity })) });
const LOG = {
  tabs: [
    { name: 'Raids', pages: [page('Chambers of Xeric', [BOW, 'Twisted bow', 1], [1, 'Never Had', 0])] },
    { name: 'Bosses', pages: [page('Abyssal Sire', [WHIP, 'Abyssal whip', 3])] },
    { name: 'Other', pages: [page('Slayer', [WHIP, 'Abyssal whip', 3])] },
  ],
};
const DROP = { type: 'new_item_obtained', data: { itemId: BOW }, enriched: { itemName: 'Twisted bow' }, createdAt: AT };
const MILESTONES = [
  { name: '99 Sailing', metric: 'sailing', measure: 'levels', createdAt: '2026-12-01T10:00:00.000Z' },
  { name: '500 Zulrah kills', metric: 'zulrah', measure: 'kills', createdAt: '1970-01-01T00:00:00.000Z' },
];

/** RuneProfile and Wise Old Man. A number answers with that status. */
function sites({ log = LOG, activities = [DROP], achievements = MILESTONES } = {}) {
  const answer = (body) =>
    typeof body === 'number' ? new Response('{}', { status: body }) : new Response(JSON.stringify(body), { status: 200 });
  return vi.fn(async (url) => {
    if (url.includes('/collection-log')) return answer(log);
    if (url.includes('/activities')) return answer(typeof activities === 'number' ? activities : { activities });
    if (url.endsWith('/players/id/7')) return answer({ id: 7, username: 'test main' });
    if (url.endsWith('/players/test%20main/achievements')) return answer(achievements);
    throw new Error(`unexpected ${url}`);
  });
}

describe('saveFavorite', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const save = (pick, { tables = world(), fetchImpl = sites(), ...over } = {}) =>
    saveFavorite({
      supabase: fakeSupabase(tables),
      authUser: { id: 'auth-1' },
      womId: 7,
      pick,
      fetchImpl,
      now: NOW,
      ...over,
    });
  const refused = async (promise, statusCode, message) => {
    const error = await promise.then(() => null, (e) => e);
    expect(error).toBeInstanceOf(FavoriteError);
    expect(error.statusCode).toBe(statusCode);
    expect(error.message).toMatch(message);
  };

  it('saves a dated drop with the name and date RuneProfile has, whatever was sent', async () => {
    const tables = world();
    const fetchImpl = sites();
    const pick = { kind: 'drop', itemId: BOW, at: AT, source: 'Chambers of Xeric', kc: 214, title: 'Made Up', date: '2020-01-01' };
    await save(pick, { tables, fetchImpl });
    expect(tables.member_favorites).toEqual([
      {
        wom_id: 7,
        kind: 'drop',
        title: 'Twisted bow',
        metric: null,
        source: 'Chambers of Xeric',
        kc: 214,
        achieved_at: '2026-11-22T18:04:09.331Z',
        date_by_member: false,
        picked_at: '2027-01-10T12:00:00.000Z',
      },
    ]);
    const asked = new URL(fetchImpl.mock.calls.find(([url]) => url.includes('/activities'))[0]);
    expect(asked.pathname).toBe('/api/v1/accounts/Test%20Main/activities');
    expect(asked.searchParams.get('from')).toBe('2026-11-22T18:04:09.331Z');
    expect(asked.searchParams.get('to')).toBe('2026-11-22T18:04:09.332Z');
  });

  it('replaces the favorite the character had', async () => {
    const tables = world({ member_favorites: [{ wom_id: 7, title: 'Old' }] });
    await save({ kind: 'drop', itemId: BOW, at: AT }, { tables });
    expect(tables.member_favorites.map((f) => f.title)).toEqual(['Twisted bow']);
  });

  it("keeps the member's own date for a drop with none on record, and says whose it is", async () => {
    const saved = await save({ kind: 'drop', itemId: WHIP, date: '2024-05-17' });
    expect(saved).toMatchObject({
      title: 'Abyssal whip',
      source: null,
      kc: null,
      achieved_at: '2024-05-17T00:00:00.000Z',
      date_by_member: true,
    });
    expect(await save({ kind: 'drop', itemId: WHIP })).toMatchObject({ achieved_at: null, date_by_member: false });
  });

  it('takes a valuable drop that has no place in the collection log', async () => {
    const shield = { type: 'valuable_drop', data: { itemId: 11284 }, enriched: { itemName: 'Dragonfire shield' }, createdAt: AT };
    const fetchImpl = sites({ activities: [shield] });
    expect(await save({ kind: 'drop', itemId: 11284, at: AT }, { fetchImpl })).toMatchObject({ title: 'Dragonfire shield' });
  });

  it('refuses a drop the character does not have', async () => {
    await refused(save({ kind: 'drop', itemId: 1 }), 409, /no longer shows that drop for Test Main/);
    await refused(save({ kind: 'drop', itemId: 999 }), 409, /no longer shows/);
    await refused(save({ kind: 'drop', itemId: WHIP, at: AT }), 409, /no longer shows/);
    await refused(save({ kind: 'drop', itemId: BOW, at: AT.replace('207', '208') }), 409, /no longer shows/);
    await refused(save({ kind: 'drop', itemId: BOW }, { fetchImpl: sites({ log: 404 }) }), 409, /no longer shows/);
  });

  it('refuses a source the item does not come from', async () => {
    await refused(save({ kind: 'drop', itemId: BOW, at: AT, source: 'Zulrah' }), 400, /does not come from there/);
  });

  it('refuses a date or kill count that cannot be right', async () => {
    for (const date of ['2012-12-31', '2027-01-13', '2026-02-31', 'last summer', 20260101]) {
      await refused(save({ kind: 'drop', itemId: WHIP, date }), 400, /Check the date/);
    }
    // Already the 11th in New Zealand.
    expect(await save({ kind: 'drop', itemId: WHIP, date: '2027-01-11' })).toMatchObject({ date_by_member: true });
    for (const kc of [0, -3, 1.5, 1000001, 'lots']) {
      await refused(save({ kind: 'drop', itemId: WHIP, kc }), 400, /kill count/);
    }
  });

  it('saves a milestone as Wise Old Man has it', async () => {
    expect(await save({ kind: 'milestone', name: '99 Sailing', metric: 'sailing', date: '2020-01-01', kc: 5 })).toMatchObject({
      kind: 'milestone',
      title: '99 Sailing',
      metric: 'sailing',
      source: 'Level milestone',
      kc: null,
      achieved_at: '2026-12-01T10:00:00.000Z',
      date_by_member: false,
    });
  });

  it('treats 1970 as no date', async () => {
    const pick = { kind: 'milestone', name: '500 Zulrah kills', metric: 'zulrah' };
    expect(await save(pick)).toMatchObject({ achieved_at: null, date_by_member: false, source: 'Kill count milestone' });
    expect(await save({ ...pick, date: '2023-03-04' })).toMatchObject({
      achieved_at: '2023-03-04T00:00:00.000Z',
      date_by_member: true,
    });
  });

  it('refuses a milestone the character has not reached', async () => {
    await refused(save({ kind: 'milestone', name: '99 Sailing', metric: 'zulrah' }), 409, /no longer shows that milestone/);
  });

  it('says so and saves nothing when it cannot check', async () => {
    const tables = world();
    const pick = { kind: 'drop', itemId: BOW, at: AT };
    await refused(save(pick, { tables, fetchImpl: sites({ log: 503 }) }), 502, /RuneProfile/);
    await refused(save(pick, { tables, fetchImpl: sites({ activities: 429 }) }), 502, /RuneProfile/);
    await refused(save(pick, { tables, fetchImpl: vi.fn().mockRejectedValue(new Error('timeout')) }), 502, /RuneProfile/);
    const milestone = { kind: 'milestone', name: '99 Sailing', metric: 'sailing' };
    await refused(save(milestone, { tables, fetchImpl: sites({ achievements: 500 }) }), 502, /Wise Old Man/);
    expect(tables.member_favorites).toEqual([]);
  });

  it('refuses anything that is not a drop or a milestone, without asking anyone', async () => {
    const fetchImpl = sites();
    for (const pick of [undefined, {}, { kind: 'constructor' }, { kind: 'drop' }, { kind: 'drop', itemId: BOW, at: 'x' }, { kind: 'milestone' }]) {
      await refused(save(pick, { fetchImpl }), 400, /Choose a/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses someone else's character and one that has left", async () => {
    const pick = { kind: 'drop', itemId: BOW, at: AT };
    const fetchImpl = sites();
    await refused(save(pick, { tables: world({ player_claims: [] }), fetchImpl }), 404, /not one of your characters/);
    await refused(save(pick, { authUser: { id: 'stranger' }, fetchImpl }), 404, /not one of your characters/);
    await refused(save(pick, { womId: 'x', fetchImpl }), 400, /Choose a character/);
    const left = world({ members: [{ wom_id: 7, name: 'Test Main', left_date: '2027-01-01', claimed_by: 'user-1' }] });
    await refused(save(pick, { tables: left, fetchImpl }), 409, /not in the clan/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('removes only your own', async () => {
    const tables = world({ member_favorites: [{ wom_id: 7 }, { wom_id: 8 }] });
    const remove = (authId) => removeFavorite({ supabase: fakeSupabase(tables), authUser: { id: authId }, womId: 7 });
    await refused(remove('stranger'), 404, /not one of your characters/);
    expect(tables.member_favorites).toHaveLength(2);
    await remove('auth-1');
    expect(tables.member_favorites).toEqual([{ wom_id: 8 }]);
  });
});
