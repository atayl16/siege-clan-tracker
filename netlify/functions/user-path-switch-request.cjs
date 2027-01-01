const { createClient } = require('@supabase/supabase-js');
const {
  getCorsHeaders,
  handlePreflight,
  errorResponse,
  parseRequestBody,
  validateEnvironment,
} = require('./utils/adminHelpers.cjs');
const { requestPathSwitch, SwitchError } = require('./utils/pathSwitch.cjs');
const { postMessage } = require('../../scripts/comp-polls/discord.cjs');

validateEnvironment();

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

/**
 * POST /.netlify/functions/user-path-switch-request  { womId, toPath, note }
 *
 * A signed-in member asks staff to move one of their own characters to the
 * other rank path ("skiller" or "fighter"). Posts to the staff Discord
 * channel. The caller is whoever the Supabase session token belongs to.
 *
 * Env: DISCORD_BOT_TOKEN, DISCORD_STAFF_CHANNEL_ID (read per request).
 */
exports.handler = async function (event) {
  const origin = event.headers.origin || event.headers.Origin;
  const headers = getCorsHeaders(origin);
  const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

  try {
    if (event.httpMethod === 'OPTIONS') return handlePreflight(event);
    if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });

    const authHeader = event.headers.authorization || event.headers.Authorization || '';
    if (!authHeader.startsWith('Bearer ')) return reply(401, { error: 'Sign in first.' });
    const { data, error: authError } = await supabase.auth.getUser(authHeader.slice(7));
    if (authError || !data?.user) return reply(401, { error: 'Your session has expired. Sign in again.' });

    // The post is the whole request, so without a channel say so rather than
    // let the member think staff have been told.
    const channelId = process.env.DISCORD_STAFF_CHANNEL_ID;
    if (!channelId || !process.env.DISCORD_BOT_TOKEN) {
      console.warn('user-path-switch-request: DISCORD_STAFF_CHANNEL_ID or DISCORD_BOT_TOKEN is not set; nothing posted');
      return reply(503, { error: 'Switch requests are not available right now. Ask a staff member on Discord.' });
    }

    const parsed = parseRequestBody(event.body);
    if (parsed.error) return reply(parsed.statusCode, { error: parsed.error });

    const request = await requestPathSwitch({
      supabase,
      authUser: data.user,
      womId: parsed.data?.womId,
      toPath: parsed.data?.toPath,
      note: parsed.data?.note,
      channelId,
      // One try, well inside the function's time limit, so a failure is
      // cleaned up and reported instead of the function being cut off.
      postMessage: (channel, message) => postMessage(channel, message, { timeoutMs: 6000, retries: 0 }),
    });
    return reply(200, { request });
  } catch (error) {
    if (error instanceof SwitchError) return reply(error.statusCode, { error: error.message });
    return errorResponse(error, origin, 'Could not send your request. Try again later.');
  }
};
