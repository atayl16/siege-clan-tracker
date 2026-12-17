import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retryDroppedRequests } from './retryDroppedRequests';

const URL_ = 'http://127.0.0.1:54321/rest/v1/rpc/redeem_claim_code';
const INIT = { method: 'POST', body: '{"p_code":"X"}' };
const DROPPED = { message: 'An invalid response was received from the upstream server' };
const reply = (status, body = {}) => new Response(JSON.stringify(body), { status });

describe('retryDroppedRequests', () => {
  let inner;
  let fetchWithRetry;

  beforeEach(() => {
    inner = vi.fn();
    fetchWithRetry = retryDroppedRequests(inner, { waitMs: 0 });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends a dropped request again, and says so', async () => {
    inner.mockResolvedValueOnce(reply(502, DROPPED)).mockResolvedValueOnce(reply(200, { success: true }));
    const res = await fetchWithRetry(URL_, INIT);
    expect(await res.json()).toEqual({ success: true });
    expect(inner).toHaveBeenCalledTimes(2);
    expect(inner).toHaveBeenLastCalledWith(URL_, INIT);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('dropped POST /rest/v1/rpc/redeem_claim_code (502)')
    );
  });

  it('gives up after three tries and passes the 502 on', async () => {
    inner.mockImplementation(async () => reply(502, DROPPED));
    const res = await fetchWithRetry(URL_, INIT);
    expect(res.status).toBe(502);
    expect((await res.json()).message).toBe(DROPPED.message);
    expect(inner).toHaveBeenCalledTimes(3);
  });

  it('passes on any other 502 at once', async () => {
    inner.mockResolvedValueOnce(reply(502, { message: 'Bad gateway' }));
    expect((await fetchWithRetry(URL_, INIT)).status).toBe(502);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('passes on other errors and successes at once', async () => {
    for (const status of [200, 401, 500, 503]) {
      inner.mockResolvedValueOnce(reply(status, DROPPED));
      expect((await fetchWithRetry(URL_, INIT)).status).toBe(status);
    }
    expect(inner).toHaveBeenCalledTimes(4);
  });

  it('does not resend a body that the first try used up', async () => {
    inner.mockResolvedValue(reply(502, DROPPED));
    expect((await fetchWithRetry(new Request(URL_, INIT))).status).toBe(502);
    expect((await fetchWithRetry(URL_, { method: 'POST', body: new ReadableStream() })).status).toBe(502);
    expect(inner).toHaveBeenCalledTimes(2);
  });
});
