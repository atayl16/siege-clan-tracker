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
let linked; // the tables whose rows point at a member
let group; // [wom_id, username] pairs
let nameChanges; // what WOM's /names returns, or an Error
let failDelete;
let failWrite; // a table whose updates fail
let beforeScoreWrite; // runs once, just before a score is written
let beforeClaimMove; // runs once, just before a claim is moved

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
    if (action === 'update' && table === 'player_claims' && beforeClaimMove) {
      const change = beforeClaimMove;
      beforeClaimMove = null;
      change();
    }
    const all = table === 'members' ? rows : linked[table];
    const hits = all.filter((r) => filters.every(([col, value]) => [value].flat().includes(r[col])));
    if (action === 'update' && failWrite === table) return { data: null, error: { message: 'write failed' } };
    if (action === 'delete') {
      // member_favorites goes with its member (ON DELETE CASCADE); the rest block the delete.
      const isLinked = (r) =>
        Object.entries(linked).some(([name, t]) => name !== 'member_favorites' && t.some((l) => l.wom_id === r.wom_id));
      if (table === 'members' && (failDelete || hits.some(isLinked))) {
        return { data: null, error: { message: 'still referenced by player_claims' } };
      }
      hits.forEach((r) => all.splice(all.indexOf(r), 1));
      if (table === 'members') {
        linked.member_favorites = linked.member_favorites.filter((f) => !hits.some((r) => r.wom_id === f.wom_id));
      }
    }
    if (action === 'update') {
      if (table === 'members' && hits.length && rows.some((r) => r.wom_id === values.wom_id && !hits.includes(r))) {
        return { data: null, error: { message: 'duplicate key value violates members_pkey' } };
      }
      if (['player_claims', 'member_favorites'].includes(table) && hits.length && all.some((r) => r.wom_id === values.wom_id && !hits.includes(r))) {
        return { data: null, error: { code: '23505', message: `duplicate key value in ${table}` } };
      }
      hits.forEach((r) => Object.assign(r, values));
    }
    if (action === 'insert') all.push(...values.map((v) => ({ ...v })));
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
    in: (col, list) => (filters.push([col, list]), builder),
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
const { syncWomMembers, pendingRenameInGroup, addSiegeScore, withAutoNote } = require('../sync-wom.cjs');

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
  failWrite = null;
  linked = { player_claims: [], claim_codes: [], claim_requests: [], user_goals: [], member_favorites: [] };
  beforeScoreWrite = null;
  beforeClaimMove = null;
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

  it('keeps the notes and past names from both records', async () => {
    Object.assign(find(OLD), { notes: 'old note', name_history: null });
    Object.assign(find(NEW), { notes: 'new note', name_history: ['earlier name'] });
    await sync();
    expect(find(OLD).notes).toContain('old note');
    expect(find(OLD).notes).toContain('Previous notes from New_Name: new note');
    expect(find(OLD).name_history).toEqual(expect.arrayContaining(['old name', 'earlier name']));
  });

  it('copies the notes once, however often the delete fails', async () => {
    find(NEW).notes = 'new note';
    failDelete = true;
    for (let run = 0; run < 3; run++) await sync();
    expect(find(OLD).notes.match(/new note/g)).toHaveLength(1);
  });

  it('copies only what people wrote, and once, when the notes also have the sync\'s own lines', async () => {
    const left = 'Automatically marked inactive - no longer in WOM group as of 2026-12-01T00:00:00.000Z';
    find(NEW).notes = `new note\n${left}\nRejoined 2026-12-02, previously left 2026-12-01`;
    failDelete = true;
    for (let run = 0; run < 3; run++) await sync();
    expect(find(OLD).notes).toBe('Previous notes from New_Name: new note\nRejoined 2026-12-14, previously left 2026-12-06');
  });

  it('copies no notes when the sync wrote them all', async () => {
    find(NEW).notes = 'Rejoined 2026-12-02, previously left 2026-12-01';
    await sync();
    expect(find(OLD).notes).toBe('Rejoined 2026-12-14, previously left 2026-12-06');
  });

  it('keeps the duplicate when its data could not be copied', async () => {
    failWrite = 'members';
    await sync();
    expect(find(NEW)).toBeDefined();
  });

  it('joins the records in one run when the old one had already been deleted', async () => {
    rows = rows.filter((r) => r.wom_id !== OLD);
    linked.player_claims = [{ id: 'a', user_id: 'me', wom_id: NEW }];
    const result = await sync();
    expect(result.errors).toBe(0);
    expect(find(NEW)).toBeUndefined();
    expect(find(OLD)).toMatchObject({ name: 'new name', active: true, siege_score: 100 });
    expect(linked.player_claims).toEqual([{ id: 'a', user_id: 'me', wom_id: OLD }]);
  });

  describe('and the duplicate was claimed', () => {
    const claim = (id, user_id, wom_id) => ({ id, user_id, wom_id });

    it('moves the claim, with its code, requests and goals, to the record that is kept', async () => {
      linked = {
        player_claims: [claim('a', 'me', NEW)],
        claim_codes: [{ id: 'b', wom_id: NEW }],
        claim_requests: [{ id: 'c', wom_id: NEW }],
        user_goals: [{ id: 'd', wom_id: NEW }, { id: 'e', wom_id: 1 }],
        member_favorites: [{ title: 'Twisted bow', wom_id: NEW }],
      };
      const result = await sync();
      expect(result.errors).toBe(0);
      expect(find(NEW)).toBeUndefined();
      expect(find(OLD)).toMatchObject({ active: true, siege_score: 550 });
      expect(linked).toEqual({
        player_claims: [claim('a', 'me', OLD)],
        claim_codes: [{ id: 'b', wom_id: OLD }],
        claim_requests: [{ id: 'c', wom_id: OLD }],
        user_goals: [{ id: 'd', wom_id: OLD }, { id: 'e', wom_id: 1 }],
        member_favorites: [{ title: 'Twisted bow', wom_id: OLD }],
      });
    });

    it('keeps the favorite the kept record already has', async () => {
      linked.player_claims = [claim('a', 'me', NEW)];
      linked.member_favorites = [{ title: 'Kept', wom_id: OLD }, { title: 'Duplicate', wom_id: NEW }];
      expect((await sync()).errors).toBe(0);
      expect(linked.member_favorites).toEqual([{ title: 'Kept', wom_id: OLD }]);
    });

    it('moves nothing twice and deletes nothing while the favorite cannot be moved', async () => {
      linked.player_claims = [claim('a', 'me', NEW)];
      linked.member_favorites = [{ title: 'Twisted bow', wom_id: NEW }];
      failWrite = 'member_favorites';
      expect((await sync()).errors).toBe(1);
      expect(find(NEW)).toBeDefined();
      failWrite = null;
      expect((await sync()).errors).toBe(0);
      expect(linked.member_favorites).toEqual([{ title: 'Twisted bow', wom_id: OLD }]);
    });

    it('drops the second claim when the same person claimed both', async () => {
      linked.player_claims = [claim('a', 'me', OLD), claim('b', 'me', NEW)];
      await sync();
      expect(linked.player_claims).toEqual([claim('a', 'me', OLD)]);
      expect(find(NEW)).toBeUndefined();
    });

    it('joins nothing when two different people claimed them', async () => {
      find(NEW).notes = 'new note';
      linked.player_claims = [claim('a', 'me', OLD), claim('b', 'them', NEW)];
      const claims = structuredClone(linked.player_claims);
      const duplicate = { ...find(NEW) };
      for (let run = 0; run < 2; run++) expect((await sync()).errors).toBe(1);
      expect(linked.player_claims).toEqual(claims);
      expect(find(NEW)).toEqual(duplicate);
      expect(find(OLD)).toMatchObject({ active: true, siege_score: 450 });
      expect(find(OLD).notes).not.toContain('new note');
    });

    it('joins nothing when someone else claimed the kept record the old way', async () => {
      find(OLD).claimed_by = 'me';
      linked.player_claims = [claim('b', 'them', NEW)];
      expect((await sync()).errors).toBe(1);
      expect(linked.player_claims).toEqual([claim('b', 'them', NEW)]);
      expect(find(NEW)).toBeDefined();
    });

    it('moves the claim when the same person claimed the kept record the old way', async () => {
      find(OLD).claimed_by = 'me';
      linked.player_claims = [claim('b', 'me', NEW)];
      expect((await sync()).errors).toBe(0);
      expect(linked.player_claims).toEqual([claim('b', 'me', OLD)]);
    });

    it('keeps a claim made the old way on the duplicate', async () => {
      find(NEW).claimed_by = 'me';
      expect((await sync()).errors).toBe(0);
      expect(find(NEW)).toBeUndefined();
      expect(find(OLD).claimed_by).toBe('me');
    });

    it.each([
      ['also the old way', () => (find(OLD).claimed_by = 'them')],
      ['the new way', () => linked.player_claims.push(claim('a', 'them', OLD))],
    ])('joins nothing when the duplicate was claimed the old way and the kept record by someone else, %s', async (_, claimKept) => {
      find(NEW).claimed_by = 'me';
      claimKept();
      expect((await sync()).errors).toBe(1);
      expect(find(NEW).claimed_by).toBe('me');
      expect(find(OLD).claimed_by).not.toBe('me');
    });

    it('still refreshes everyone else while the two records wait for staff', async () => {
      linked.player_claims = [claim('a', 'me', OLD), claim('b', 'them', NEW)];
      await sync(); // the old record comes back
      womFetch.mockClear();
      for (let hour = 0; hour < 4; hour++) {
        await sync();
        vi.setSystemTime(Date.now() + DAY / 24);
      }
      const refreshed = womFetch.mock.calls.map(([url]) => url).filter((url) => url.includes('/players/id/'));
      expect(refreshed.map((url) => Number(url.split('/').pop())).sort()).toEqual([1, OLD]);
    });

    it('joins nothing when someone claims the kept record just before the move', async () => {
      find(NEW).claimed_by = 'me';
      linked.player_claims = [claim('a', 'me', NEW)];
      linked.user_goals = [{ id: 'd', wom_id: NEW }];
      beforeClaimMove = () => linked.player_claims.push(claim('b', 'them', OLD));
      for (let run = 0; run < 2; run++) expect((await sync()).errors).toBe(1);
      expect(linked.player_claims).toEqual([claim('a', 'me', NEW), claim('b', 'them', OLD)]);
      expect(linked.user_goals).toEqual([{ id: 'd', wom_id: NEW }]);
      expect(find(NEW).claimed_by).toBe('me');
      expect(find(OLD).claimed_by).toBeUndefined();
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('two different people have claimed them'));
    });

    it('joins nothing until the claim can be moved', async () => {
      linked.player_claims = [claim('a', 'me', NEW)];
      failWrite = 'player_claims';
      expect((await sync()).errors).toBe(1);
      expect(find(NEW)).toBeDefined();
      expect(find(OLD).siege_score).toBe(450);

      failWrite = null;
      expect((await sync()).errors).toBe(0);
      expect(find(OLD).siege_score).toBe(550);
    });
  });
});

it('keeps a member\'s notes when they leave and come back, without repeating its own', async () => {
  nameChanges = [];
  rows = [row(1, 'someone else'), row(2, 'comes and goes', { notes: 'first line\nsecond line' })];
  for (let round = 0; round < 3; round++) {
    group = [[1, 'someone else']];
    await sync();
    expect(find(2).notes).toMatch(/^first line\nsecond line\n/);
    expect(find(2).notes.match(/Automatically marked inactive/g)).toHaveLength(1);

    vi.setSystemTime(Date.now() + DAY);
    group.push([2, 'comes and goes']);
    await sync();
    expect(find(2)).toMatchObject({ active: true, left_date: null });
    expect(find(2).notes.match(/Rejoined/g)).toHaveLength(1);
    vi.setSystemTime(Date.now() + DAY);
  }
  expect(find(2).notes.split('\n')).toHaveLength(4);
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

describe('withAutoNote', () => {
  it.each([null, '', '  '])('is only the automatic line when the notes were %j', (notes) => {
    expect(withAutoNote(notes, 'Rejoined 2026-12-14, previously left 2026-12-10')).toBe('Rejoined 2026-12-14, previously left 2026-12-10');
  });

  it('only replaces the sync\'s own lines', () => {
    const notes = 'Rejoined after a break, ask them about events\n\nRejoined 2026-12-01, previously left 2026-11-30';
    expect(withAutoNote(notes, 'Rejoined 2026-12-14, previously left 2026-12-10')).toBe(
      'Rejoined after a break, ask them about events\n\nRejoined 2026-12-14, previously left 2026-12-10'
    );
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
