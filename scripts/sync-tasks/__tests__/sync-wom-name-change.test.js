// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

/**
 * A member who changes name before WOM approves it, through the whole sync.
 * Until approval WOM has two players: the old ID (OLD), out of the group, and
 * a new one (NEW) in it. On approval the group goes back to the old ID.
 *
 * sync-wom.cjs makes its Supabase client and loads node-fetch as it loads, so
 * both are swapped in require's cache first.
 */
const require = createRequire(import.meta.url);
const OLD = 100;
const NEW = 200;
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString();

let rows; // the members table
let group; // [wom_id, username] pairs
let nameChanges; // what WOM's /names returns, or an Error
let failDelete;
let beforeScoreWrite; // runs once, just before a score is written

/** Enough of the Supabase query builder for the calls sync-wom makes. */
function query(table) {
  const filters = [];
  let action = 'select';
  let values;
  let single = false;
  const run = () => {
    if (table === 'sync_logs') return { data: null, error: null };
    if (action === 'update' && 'siege_score' in values && beforeScoreWrite) {
      const change = beforeScoreWrite;
      beforeScoreWrite = null;
      change();
    }
    const hits = rows.filter((r) => filters.every(([col, value]) => r[col] === value));
    if (action === 'delete') {
      if (failDelete) return { data: null, error: { message: 'still referenced by player_claims' } };
      rows = rows.filter((r) => !hits.includes(r));
    }
    if (action === 'update') hits.forEach((r) => Object.assign(r, values));
    if (action === 'insert') rows.push(...values);
    const data = hits.map((r) => ({ ...r }));
    return { data: single ? data[0] : data, error: null };
  };
  const builder = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    single: () => ((single = true), builder),
    eq: (col, value) => (filters.push([col, value]), builder),
    is: (col, value) => (filters.push([col, value]), builder),
    insert: (v) => ((action = 'insert'), (values = v), builder),
    update: (v) => ((action = 'update'), (values = v), builder),
    upsert: () => builder,
    delete: () => ((action = 'delete'), builder),
    then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
  };
  return builder;
}

const rpc = vi.fn(async (name, { p_wom_id }) => {
  rows = rows.filter((r) => r.wom_id !== p_wom_id);
  return { data: true, error: null };
});

const womFetch = vi.fn(async (url) => {
  const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
  if (url.includes('/names?')) {
    if (nameChanges instanceof Error) throw nameChanges;
    return reply(nameChanges);
  }
  if (url.includes('/groups/')) {
    return reply({
      memberships: group.map(([id, username]) => ({
        playerId: id,
        role: 'ruby',
        createdAt: daysAgo(1),
        player: { username, displayName: username },
      })),
    });
  }
  const id = Number(url.split('/').pop());
  const name = group.find(([womId]) => womId === id)?.[1];
  return reply({ id, username: name, displayName: name, type: 'regular', latestSnapshot: null });
});

const stub = (id, exports) => {
  const path = require.resolve(id);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
};
stub('@supabase/supabase-js', { createClient: () => ({ from: query, rpc }) });
stub('node-fetch', womFetch);
process.env.WOM_GROUP_ID = '1';
delete process.env.WOM_VERIFICATION_CODE;
const { syncWomMembers, pendingRenameInGroup, addSiegeScore } = require('../sync-wom.cjs');

const row = (wom_id, name, over = {}) => ({
  wom_id, name, wom_name: name, active: true, left_date: null, womrole: 'ruby', siege_score: 0,
  first_xp: 1000, first_lvl: 10, join_date: daysAgo(300), name_history: [], notes: null, current_xp: 5000, ...over,
});
const find = (id) => rows.find((r) => r.wom_id === id);
const pending = (over = {}) => ({ id: 1, playerId: OLD, oldName: 'old name', newName: 'New Name', status: 'pending', ...over });

async function sync() {
  const done = syncWomMembers();
  await vi.runAllTimersAsync();
  return done;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-14T18:00:00Z') });
  for (const method of ['log', 'warn', 'error']) vi.spyOn(console, method).mockImplementation(() => {});
  rpc.mockClear();
  failDelete = false;
  beforeScoreWrite = null;
  nameChanges = [pending()];
  group = [[NEW, 'new name'], [1, 'someone else']];
  rows = [
    row(OLD, 'old name', { active: false, left_date: daysAgo(8), siege_score: 450 }),
    row(NEW, 'new name', { siege_score: 100, join_date: daysAgo(8), first_xp: 5000 }),
    row(1, 'someone else'),
  ];
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('while WOM has not approved the name change', () => {
  it('keeps the old record past 7 days', async () => {
    const result = await sync();
    expect(find(OLD).siege_score).toBe(450);
    expect(result).toMatchObject({ removed: 0, errors: 0 });
  });

  it('still deletes someone who really left', async () => {
    nameChanges = [];
    const result = await sync();
    expect(find(OLD)).toBeUndefined();
    expect(result.removed).toBe(1);
  });

  it('keeps one and deletes the other when both are due', async () => {
    rows.push(row(300, 'gone for good', { active: false, left_date: daysAgo(9) }));
    await sync();
    expect(rpc.mock.calls.map(([, args]) => args.p_wom_id)).toEqual([300]);
  });

  it('deletes nobody when WOM cannot say', async () => {
    nameChanges = new Error('WOM is down');
    const result = await sync();
    expect(rpc).not.toHaveBeenCalled();
    expect(result.errors).toBe(1);
  });
});

describe('once WOM approves it', () => {
  beforeEach(() => {
    group = [[OLD, 'new name'], [1, 'someone else']];
    nameChanges = [];
    find(NEW).name = 'New_Name'; // a display name; WOM's username has a space
  });

  it('brings the old record back under the new name, with the points from both', async () => {
    const joined = find(OLD).join_date;
    await sync();
    expect(find(NEW)).toBeUndefined();
    expect(find(OLD)).toMatchObject({ name: 'new name', active: true, left_date: null, siege_score: 550, first_xp: 1000 });
    expect(find(OLD).join_date).toBe(joined);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('never adds the points twice when the duplicate cannot be deleted', async () => {
    failDelete = true;
    await sync();
    await sync();
    expect(find(OLD).siege_score).toBe(450);

    failDelete = false;
    await sync();
    expect(find(OLD).siege_score).toBe(550);
  });
});

describe('someone who leaves while a member with a similar name stays', () => {
  const STAYS = 1;
  const LEAVES = 2;
  const setUp = (leaver, ...others) => {
    nameChanges = [];
    group = others.map((name, i) => [STAYS + i * 10, name]);
    rows = [
      ...group.map(([id, name]) => row(id, name, { siege_score: 20, join_date: daysAgo(30), first_xp: 4000, first_lvl: 40 })),
      row(LEAVES, leaver, { siege_score: 300, name_history: ['older name'], notes: 'a note' }),
    ];
  };
  const expectLeft = () =>
    expect(find(LEAVES)).toMatchObject({
      active: false, left_date: expect.stringMatching(/^2026-12-14T/), siege_score: 300, name_history: ['older name'], first_xp: 1000,
    });

  it.each([
    ['is part of theirs', 'bobby', ['bobby tables']],
    ['contains theirs', 'bobby tables', ['bobby']],
    ['is like several others', 'bobby', ['bobby tables', 'iron bobby']],
  ])('marks them as left and changes nobody else when their name %s', async (_, leaver, others) => {
    setUp(leaver, ...others);
    const before = structuredClone(rows.filter((r) => r.wom_id !== LEAVES));
    const result = await sync();
    expectLeft();
    expect(rows.filter((r) => r.wom_id !== LEAVES)).toEqual(before);
    expect(result).toMatchObject({ deactivated: 1, nameUpdates: 0, errors: 0 });
  });

  it('does not hand their record to a similar name that has just joined', async () => {
    setUp('bobby', 'someone else');
    group.push([3, 'bobby tables']);
    await sync();
    expectLeft();
    expect(find(3)).toMatchObject({ name: 'bobby tables', siege_score: 0, name_history: [] });
  });

  it('keeps their record for 7 days, then removes it the usual way', async () => {
    setUp('bobby', 'bobby tables');
    await sync();
    vi.setSystemTime(Date.now() + 6 * DAY);
    await sync();
    expect(find(LEAVES)).toBeDefined();
    expect(rpc).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 2 * DAY);
    await sync();
    expect(rpc.mock.calls).toEqual([['remove_departed_member', { p_wom_id: LEAVES }]]);
  });

  it('raises no error for a leaver whose claim blocks a delete', async () => {
    setUp('bobby', 'bobby tables');
    failDelete = true;
    expect((await sync()).errors).toBe(0);
    expect((await sync()).errors).toBe(0);
    expect(find(LEAVES)).toMatchObject({ active: false, siege_score: 300 });
  });
});

it('keeps one record through a name change to a similar name, from leaving to approval', async () => {
  group = [[NEW, 'old name 2'], [1, 'someone else']];
  nameChanges = [pending({ newName: 'Old Name 2' })];
  rows = [row(OLD, 'old name', { siege_score: 450 }), row(NEW, 'old name 2', { siege_score: 100 }), row(1, 'someone else')];
  await sync();
  expect(find(OLD)).toMatchObject({ active: false, siege_score: 450 });

  vi.setSystemTime(Date.now() + 8 * DAY);
  await sync();
  expect(find(OLD).siege_score).toBe(450);

  group = [[OLD, 'old name 2'], [1, 'someone else']];
  nameChanges = [];
  await sync();
  expect(find(NEW)).toBeUndefined();
  expect(find(OLD)).toMatchObject({ name: 'old name 2', active: true, left_date: null, siege_score: 550 });
});

describe('pendingRenameInGroup', () => {
  const inGroup = new Map([['new name', {}]]);

  it('compares names as WOM does, and IDs whether text or number', () => {
    expect(pendingRenameInGroup({ wom_id: String(OLD) }, [pending({ newName: 'New_Name' })], inGroup)).not.toBeNull();
  });

  it.each([
    ['already decided', { status: 'denied' }],
    ['another player', { playerId: 999 }],
    ['to a name that is not in the group', { newName: 'Elsewhere' }],
  ])('ignores a change that is %s', (_, over) => {
    expect(pendingRenameInGroup({ wom_id: OLD }, [pending(over)], inGroup)).toBeNull();
  });
});

describe('addSiegeScore', () => {
  it('adds to the newest score when an award lands in between', async () => {
    beforeScoreWrite = () => (find(OLD).siege_score = 600);
    await expect(addSiegeScore({ from: query }, OLD, 100)).resolves.toBe(700);
    expect(find(OLD).siege_score).toBe(700);
  });

  it('counts an empty score as 0', async () => {
    find(OLD).siege_score = null;
    await expect(addSiegeScore({ from: query }, OLD, 100)).resolves.toBe(100);
  });
});
