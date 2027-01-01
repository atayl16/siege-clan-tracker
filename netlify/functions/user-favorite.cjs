const { createClient } = require('@supabase/supabase-js');
const {
  getCorsHeaders,
  handlePreflight,
  errorResponse,
  parseRequestBody,
  validateEnvironment,
} = require('./utils/adminHelpers.cjs');
const { saveFavorite, removeFavorite, FavoriteError } = require('./utils/favorites.cjs');

validateEnvironment();

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

/**
 * POST /.netlify/functions/user-favorite
 *   { womId, pick }          save a favorite (see saveFavorite for pick)
 *   { womId, remove: true }  remove it
 *
 * A signed-in member picks the favorite drop or milestone for one of their
 * own characters. The caller is whoever the Supabase session token belongs to.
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

    const parsed = parseRequestBody(event.body);
    if (parsed.error) return reply(parsed.statusCode, { error: parsed.error });
    const { womId, pick, remove } = parsed.data ?? {};

    if (remove === true) {
      await removeFavorite({ supabase, authUser: data.user, womId });
      return reply(200, { favorite: null });
    }
    const favorite = await saveFavorite({
      supabase,
      authUser: data.user,
      womId,
      pick,
      womApiKey: process.env.WOM_API_KEY,
    });
    return reply(200, { favorite });
  } catch (error) {
    if (error instanceof FavoriteError) return reply(error.statusCode, { error: error.message });
    return errorResponse(error, origin, 'Could not save your favorite. Try again later.');
  }
};
