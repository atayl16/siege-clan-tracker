/**
 * Sends a request again when the local Supabase gateway drops it.
 *
 * Kong, the gateway in front of the local stack, keeps its connections to
 * PostgREST open between requests. Now and then in CI it sends a request down
 * one that PostgREST has just closed. Kong retries a GET or HEAD by itself,
 * but not a POST, so an RPC call or an insert comes back as a 502 with the
 * message below. The gateway log shows "upstream prematurely closed
 * connection" or "Connection reset by peer" next to it.
 *
 * PostgREST logs nothing when this happens: the connection closed before it
 * read the request. If one ever had run, the second try would most likely be
 * refused as a repeat (a code already used, a duplicate row), and the test
 * would fail with that message.
 *
 * Only this exact error is sent again, at most twice. Any other 5xx, or this
 * one three times running, still reaches the test. Installed for every test
 * file in src/setupTests.js, so plain fetch, supabase-js and the Netlify
 * functions an integration test calls are all covered. Unit tests mock fetch
 * and never see it.
 */
const DROPPED = 'An invalid response was received from the upstream server';

export function retryDroppedRequests(fetchImpl, { tries = 3, waitMs = 200 } = {}) {
  return async function fetchRetryingDrops(input, init) {
    for (let attempt = 1; ; attempt++) {
      const res = await fetchImpl(input, init);
      if (res.status !== 502 || attempt === tries || !canResend(input, init)) return res;
      if (!(await res.clone().text()).includes(DROPPED)) return res;

      const path = new URL(String(input), 'http://localhost').pathname;
      console.warn(
        `Local gateway dropped ${init?.method ?? 'GET'} ${path} (502), sending it again (${attempt} of ${tries - 1})`
      );
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  };
}

// A Request object or a streamed body is used up by the first try.
function canResend(input, init) {
  return !(input instanceof Request) && !(init?.body instanceof ReadableStream);
}
