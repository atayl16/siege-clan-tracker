import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { requestPathSwitch, renderPathSwitchAlert, SwitchError } = require('../utils/pathSwitch.cjs');

const NOW = Date.parse('2027-01-10T12:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 24 * 60 * 60 * 1000).toISOString();

/** A stand-in for the service-role client. Filters apply for real. */
function fakeSupabase(tables, { beforeWrite = null, failOn = null } = {}) {
  const from = (table) => {
    const q = { filters: [], or: null, op: 'select', values: null };
    const matches = () => {
      let rows = tables[table];
      if (q.or) {
        const ids = [...q.or.matchAll(/\.eq\.([^,]+)/g)].map((m) => m[1]);
        rows = rows.filter((r) => ids.includes(r.id) || ids.includes(r.supabase_auth_id));
      }
      return rows.filter((r) => q.filters.every(([col, val]) => r[col] === val));
    };
    const run = () => {
      if (q.op !== 'select') beforeWrite?.(tables);
      if (q.op === failOn) return { data: null, error: { message: 'connection reset' } };
      if (q.op === 'insert') {
        if (tables[table].some((r) => r.wom_id === q.values.wom_id)) return { data: null, error: { code: '23505' } };
        tables[table].push({ ...q.values });
        return { data: null, error: null };
      }
      if (q.op === 'delete') {
        const gone = matches();
        tables[table] = tables[table].filter((r) => !gone.includes(r));
        return { data: null, error: null };
      }
      const rows = matches();
      if (q.op === 'update') rows.forEach((r) => Object.assign(r, q.values));
      return { data: rows.map((r) => ({ ...r })), error: null };
    };
    const builder = {
      select: () => builder,
      eq(col, val) { q.filters.push([col, val]); return builder; },
      or(expr) { q.or = expr; return builder; },
      limit: () => builder,
      insert(values) { q.op = 'insert'; q.values = values; return builder; },
      update(values) { q.op = 'update'; q.values = values; return builder; },
      delete() { q.op = 'delete'; return builder; },
      async maybeSingle() { const r = run(); return { ...r, data: r.data[0] ?? null }; },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  };
  return { from };
}

const member = (over = {}) => ({
  wom_id: 7,
  name: 'Test_Main',
  womrole: 'ruby',
  current_lvl: 1950,
  current_xp: 65100000,
  first_xp: 40000000,
  ehb: 312.4,
  left_date: null,
  claimed_by: null,
  ...over,
});

const world = (over = {}) => ({
  users: [{ id: 'user-1', supabase_auth_id: 'auth-1', username: 'test_user' }],
  members: [member()],
  player_claims: [{ wom_id: 7, user_id: 'user-1' }],
  path_switch_requests: [],
  ...over,
});

describe('requestPathSwitch', () => {
  let postMessage;
  beforeEach(() => {
    postMessage = vi.fn().mockResolvedValue({ id: 'msg-1' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const ask = (tables, over = {}, opts) =>
    requestPathSwitch({
      supabase: fakeSupabase(tables, opts),
      authUser: { id: 'auth-1' },
      womId: 7,
      toPath: 'fighter',
      note: '',
      channelId: 'staff-channel',
      postMessage,
      now: NOW,
      ...over,
    });

  it('tells staff the character, where it is now and the rank to give it', async () => {
    const tables = world();
    const request = await ask(tables, { note: 'I mostly boss these days' });

    expect(request).toEqual({ wom_id: 7, to_path: 'fighter', requested_at: new Date(NOW).toISOString() });
    expect(tables.path_switch_requests).toEqual([{ ...request, user_id: 'user-1', posted_at: expect.any(String) }]);
    const [channel, message] = postMessage.mock.calls[0];
    expect(channel).toBe('staff-channel');
    expect(message.embeds[0].description).toBe(
      [
        '**test\\_user** wants to move **Test\\_Main** to the **Combat Path**.',
        '',
        'Now: Ruby, Skiller Path (25.1M clan XP)',
        'Switch to: **Leader** (312 EHB)',
        '',
        '> I mostly boss these days',
        '',
        'Change their rank in game. The site follows once Wise Old Man shows it.',
      ].join('\n')
    );
    expect(message.allowed_mentions).toEqual({ parse: [] });
  });

  it('works the other way round', async () => {
    await ask(world({ members: [member({ womrole: 'leader' })] }), { toPath: 'skiller' });
    const text = postMessage.mock.calls[0][1].embeds[0].description;
    expect(text).toContain('Now: Leader, Combat Path (312 EHB)');
    expect(text).toContain('Switch to: **Ruby** (25.1M clan XP)');
  });

  it('accepts a claim made the old way, in members.claimed_by', async () => {
    await ask(world({ members: [member({ claimed_by: 'user-1' })], player_claims: [] }));
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it("refuses someone else's character, one that does not exist, and a caller with no account", async () => {
    const notYours = { statusCode: 404, message: 'That is not one of your characters.' };
    await expect(ask(world({ player_claims: [{ wom_id: 7, user_id: 'user-2' }] }))).rejects.toMatchObject(notYours);
    await expect(ask(world(), { womId: 99 })).rejects.toMatchObject(notYours);
    await expect(ask(world({ users: [] }))).rejects.toMatchObject(notYours);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('refuses a switch that makes no sense', async () => {
    for (const over of [{ womId: 'abc' }, { womId: -1 }, { toPath: 'pvp' }, { toPath: 'constructor' }, { toPath: null }]) {
      await expect(ask(world(), over)).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(ask(world(), { note: 'x'.repeat(501) })).rejects.toMatchObject({ statusCode: 400 });
    await expect(ask(world(), { toPath: 'skiller' })).rejects.toThrow('already on the Skiller Path');
    await expect(ask(world({ members: [member({ womrole: 'general' })] }))).rejects.toThrow('not on a rank path');
    await expect(ask(world({ members: [member({ left_date: daysAgo(1) })] }))).rejects.toThrow('not in the clan');
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('posts the same request once in a week, then lets it be asked again', async () => {
    const tables = world();
    await ask(tables);
    await expect(ask(tables)).rejects.toMatchObject({ statusCode: 409 });
    await expect(ask(tables, { now: NOW + 6.9 * 86400000 })).rejects.toBeInstanceOf(SwitchError);
    expect(postMessage).toHaveBeenCalledTimes(1);

    await ask(tables, { now: NOW + 7 * 86400000 });
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(tables.path_switch_requests).toHaveLength(1);
  });

  it('lets them ask to go back straight after a switch, and a new owner ask afresh', async () => {
    const back = world({
      members: [member({ womrole: 'leader' })],
      path_switch_requests: [{ wom_id: 7, user_id: 'user-1', to_path: 'fighter', requested_at: daysAgo(1), posted_at: daysAgo(1) }],
    });
    await ask(back, { toPath: 'skiller' });
    const newOwner = world({
      path_switch_requests: [{ wom_id: 7, user_id: 'user-2', to_path: 'fighter', requested_at: daysAgo(1), posted_at: daysAgo(1) }],
    });
    await ask(newOwner);
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it('posts once for a double click', async () => {
    // The other click's row lands between this one's read and its write.
    const other = { wom_id: 7, user_id: 'user-1', to_path: 'fighter', requested_at: new Date(NOW - 5).toISOString() };
    await expect(
      ask(world(), {}, { beforeWrite: (t) => t.path_switch_requests.push({ ...other }) })
    ).rejects.toMatchObject({ statusCode: 409 });

    const old = world({ path_switch_requests: [{ ...other, requested_at: daysAgo(30) }] });
    await expect(
      ask(old, {}, { beforeWrite: (t) => Object.assign(t.path_switch_requests[0], other) })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('says so and can be tried again when the post fails, even on a timeout', async () => {
    const tables = world();
    postMessage.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await expect(ask(tables)).rejects.toMatchObject({ statusCode: 502 });
    expect(tables.path_switch_requests).toEqual([]);
    await ask(tables);
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it('can be tried again a minute later when a failed post could not be cleaned up', async () => {
    const tables = world();
    postMessage.mockRejectedValueOnce(new Error('Missing Access'));
    await expect(ask(tables, {}, { failOn: 'delete' })).rejects.toMatchObject({ statusCode: 502 });
    expect(tables.path_switch_requests).toMatchObject([{ wom_id: 7, posted_at: null }]);
    expect(console.error.mock.calls.at(-1)[0]).toContain('path switch for 7');

    // It may still be on its way, so never say that staff have it.
    await expect(ask(tables, { now: NOW + 59_000 })).rejects.toThrow('already being sent');
    await ask(tables, { now: NOW + 60_000 });
    expect(postMessage).toHaveBeenCalledTimes(2);
    await expect(ask(tables, { now: NOW + 120_000 })).rejects.toThrow('Staff have your request');
  });

  it('still says it was sent when only marking it as posted fails', async () => {
    const request = await ask(world(), {}, { failOn: 'update' });
    expect(request.to_path).toBe('fighter');
    expect(console.error.mock.calls.at(-1)[0]).toContain('posted, but not marked');
  });
});

describe('renderPathSwitchAlert', () => {
  it('rounds clan XP down, so it never reads as the next rank', () => {
    const short = member({ womrole: 'mentor', first_xp: 0, current_xp: 39960000 });
    const text = renderPathSwitchAlert({ member: short, toPath: 'skiller', username: 'test_user' }).embeds[0].description;
    expect(text).toContain('Switch to: **Ruby** (39.9M clan XP)');
  });

  it('leaves out an empty note and a missing username', () => {
    const text = renderPathSwitchAlert({ member: member(), toPath: 'fighter', username: null, note: '  ' }).embeds[0].description;
    expect(text.startsWith('A member wants to move')).toBe(true);
    expect(text).not.toContain('>');
  });
});
