/**
 * fetch, for seeding data in *.integration.test.js files.
 *
 * The local Supabase gateway in CI sometimes drops a request and answers 502,
 * which failed whole test files before a test had run. This asks again after
 * a gateway error, and says so in the log.
 *
 * Setup only. Plain fetch already sends a request again after the gateway's
 * dropped-connection 502 (retryDroppedRequests.js); this also waits out other
 * gateway errors. A request a test is checking must use plain fetch, so any
 * other gateway error still fails that test.
 */
const GATEWAY_ERRORS = [502, 503, 504];

export async function setupFetch(url, init, { tries = 4, waitMs = 500 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, init);

    // The write can land even though the gateway answered with an error. The
    // next try is then refused as a duplicate: the row is there, so carry on.
    if (attempt > 1 && res.status === 409 && (await res.clone().json()).code === '23505') {
      return new Response(null, { status: 201 });
    }
    if (!GATEWAY_ERRORS.includes(res.status) || attempt === tries) return res;

    console.warn(`Test setup: ${res.status} from ${new URL(url).pathname}, trying again (${attempt} of ${tries - 1})`);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}
