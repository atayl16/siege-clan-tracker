const { createClient } = require('@supabase/supabase-js');
const {
  getCorsHeaders,
  handlePreflight,
  validateAuth,
  errorResponse,
  validateEnvironment,
} = require('./utils/adminHelpers.cjs');

validateEnvironment();

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

/** A WOM ID from the query string, or null unless it is a positive whole number. */
function parseWomId(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,12}$/.test(text)) return null;
  const id = Number(text);
  return id > 0 ? id : null;
}

/**
 * A former member's saved join date, starting XP and starting level
 * (member_baselines), for the admin member editor's "Use Old Stats".
 * Responds with data: null when nothing is saved for them.
 *
 * GET ?womId=123. member_baselines is service role only, so this goes
 * through a function like the other admin reads. Called when an admin opens
 * a member in the editor.
 */
exports.handler = async function (event) {
  const origin = event.headers.origin || event.headers.Origin;
  const headers = getCorsHeaders(origin);

  try {
    if (event.httpMethod === 'OPTIONS') {
      return handlePreflight(event);
    }

    const authError = await validateAuth(event);
    if (authError) return authError;

    if (event.httpMethod !== 'GET') {
      return {
        statusCode: 405,
        headers,
        body: JSON.stringify({ error: 'Method not allowed' }),
      };
    }

    const womId = parseWomId(event.queryStringParameters?.womId);
    if (!womId) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'A numeric womId is required' }),
      };
    }

    const { data, error } = await supabase
      .from('member_baselines')
      .select('wom_id, join_date, first_xp, first_lvl, left_date, saved_at')
      .eq('wom_id', womId)
      .maybeSingle();

    if (error) throw error;

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ success: true, data: data ?? null }),
    };
  } catch (error) {
    return errorResponse(error, origin, 'Failed to load old stats');
  }
};

exports.parseWomId = parseWomId;
