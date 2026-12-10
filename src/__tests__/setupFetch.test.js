import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupFetch } from './setupFetch';

const URL_ = 'http://127.0.0.1:54321/rest/v1/users';
const reply = (status, body = {}) => new Response(JSON.stringify(body), { status });
const seed = () => setupFetch(URL_, { method: 'POST', body: '{}' }, { waitMs: 0 });

describe('setupFetch', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks again after a gateway error, and says so', async () => {
    fetch.mockResolvedValueOnce(reply(502)).mockResolvedValueOnce(reply(201));
    expect((await seed()).status).toBe(201);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith(URL_, { method: 'POST', body: '{}' });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('502 from /rest/v1/users'));
  });

  it('counts a write that landed behind a gateway error as done', async () => {
    fetch.mockResolvedValueOnce(reply(502)).mockResolvedValueOnce(reply(409, { code: '23505' }));
    expect((await seed()).status).toBe(201);
  });

  it('passes on a duplicate that was there before the first try', async () => {
    fetch.mockResolvedValueOnce(reply(409, { code: '23505' }));
    expect((await seed()).status).toBe(409);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('passes on any other refusal, with its message', async () => {
    fetch.mockResolvedValueOnce(reply(502)).mockResolvedValueOnce(reply(409, { code: '23503', message: 'no such user' }));
    const res = await seed();
    expect(res.status).toBe(409);
    expect((await res.json()).message).toBe('no such user');
  });

  it('gives up when the gateway stays down', async () => {
    fetch.mockImplementation(async () => reply(502));
    expect((await seed()).status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
