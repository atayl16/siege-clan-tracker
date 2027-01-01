/**
 * A member asks staff to move one of their characters to the other rank path
 * (Skiller or Combat), as a post in the staff Discord channel.
 *
 * Nothing on the site approves it: ranks are given in game and the hourly
 * sync copies them from Wise Old Man, so the switch shows up by itself once
 * staff have made it. path_switch_requests holds only the last time each
 * character asked, so the profile can say so and the same request is not
 * posted again for a week. The member's note goes to Discord and is not kept.
 *
 * The request is recorded BEFORE posting, so a double click posts once, and
 * posted_at is set once Discord has it. Only a posted request makes the
 * member wait a week. If the post fails in any way the record is removed and
 * the member is told; a record left behind without posted_at counts for a
 * minute, then can be asked again. Unlike a claim request there is no queue
 * on the site to catch it, so a possible second post is better than a
 * request nobody sees.
 *
 * No pings. Kept free of request handling so it can be tested with stand-ins.
 */

const { escapeMarkdown, quoteNote } = require('./claimRequestAlert.cjs');
const { PATHS, rankPathOf, heldRank, pathValue, earnedRank } = require('./rankPaths.cjs');

// Also SWITCH_WAIT_DAYS in src/hooks/usePathSwitch.js.
const WAIT_DAYS = 7;
// How long a request with no posted_at may still be on its way to Discord.
// Longer than the function can run.
const SENDING_MS = 60 * 1000;
const NOTE_LIMIT = 500;
const EMBED_COLOR = 0xff9800; // the site's orange

class SwitchError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

/** "512 EHB" or "41.2M clan XP", rounded down so it never reads as a rank not reached. */
function statText(member, path) {
  const value = pathValue(member, path);
  return path === 'skiller' ? `${(Math.floor(value / 1e5) / 10).toFixed(1)}M clan XP` : `${Math.floor(value).toLocaleString('en-GB')} EHB`;
}

/**
 * @param {object} args
 * @param {object} args.member - name, womrole, current_lvl, current_xp, first_xp, ehb
 * @param {"skiller" | "fighter"} args.toPath
 * @param {string|null} args.username - the requester's site username
 * @param {string} [args.note]
 * @returns a Discord message body
 */
function renderPathSwitchAlert({ member, toPath, username, note }) {
  const fromPath = rankPathOf(member.womrole);
  const who = username ? `**${escapeMarkdown(username)}**` : 'A member';
  const quoted = quoteNote(note);
  const lines = [
    `${who} wants to move **${escapeMarkdown(member.name)}** to the **${PATHS[toPath].label}**.`,
    '',
    `Now: ${heldRank(member.womrole)}, ${PATHS[fromPath].label} (${statText(member, fromPath)})`,
    `Switch to: **${earnedRank(member, toPath)}** (${statText(member, toPath)})`,
    ...(quoted.length ? ['', ...quoted] : []),
    '',
    'Change their rank in game. The site follows once Wise Old Man shows it.',
  ];

  return {
    embeds: [{ color: EMBED_COLOR, title: 'Rank path switch request', description: lines.join('\n') }],
    allowed_mentions: { parse: [] },
  };
}

/**
 * Record the request as not posted yet, or throw if this character asked for
 * the same path in the last week or is asking right now.
 */
async function recordRequest({ supabase, womId, userId, toPath, now }) {
  const beingSent = () => new SwitchError('This request is already being sent. Check again in a minute.', 409);
  const row = {
    wom_id: womId,
    user_id: userId,
    to_path: toPath,
    requested_at: new Date(now).toISOString(),
    posted_at: null,
  };

  const { data: last, error: readError } = await supabase
    .from('path_switch_requests')
    .select('user_id, to_path, requested_at, posted_at')
    .eq('wom_id', womId)
    .maybeSingle();
  if (readError) throw readError;

  if (!last) {
    const { error } = await supabase.from('path_switch_requests').insert(row);
    if (error?.code === '23505') throw beingSent(); // the other half of a double click
    if (error) throw error;
    return row;
  }

  if (last.user_id === userId && last.to_path === toPath) {
    const age = now - new Date(last.requested_at).getTime();
    if (last.posted_at && age < WAIT_DAYS * 24 * 60 * 60 * 1000) {
      throw new SwitchError('You have already asked for this switch. Staff have your request on Discord.', 409);
    }
    if (!last.posted_at && age < SENDING_MS) throw beingSent();
  }

  // Only if nobody has asked since the read above.
  const { data: updated, error } = await supabase
    .from('path_switch_requests')
    .update(row)
    .eq('wom_id', womId)
    .eq('requested_at', last.requested_at)
    .select('wom_id');
  if (error) throw error;
  if (!updated?.length) throw beingSent();
  return row;
}

/** Note that Discord has the request, which starts the week's wait. */
async function markPosted(supabase, row) {
  const { error } = await supabase
    .from('path_switch_requests')
    .update({ posted_at: new Date().toISOString() })
    .eq('wom_id', row.wom_id)
    .eq('requested_at', row.requested_at);
  // Staff have it, so the member is still told it was sent.
  if (error) console.error(`path switch for ${row.wom_id}: posted, but not marked as posted:`, error.message || error);
}

/** Forget a request that was not posted, so it can be sent again at once. */
async function forgetRequest(supabase, row) {
  const { error } = await supabase
    .from('path_switch_requests')
    .delete()
    .eq('wom_id', row.wom_id)
    .eq('requested_at', row.requested_at);
  // It stops counting after SENDING_MS anyway.
  if (error) console.error(`path switch for ${row.wom_id}: not posted, and not removed:`, error.message || error);
}

/**
 * @param {object} args
 * @param {object} args.supabase - service-role client
 * @param {{ id: string }} args.authUser - the caller, from supabase.auth.getUser(token)
 * @param {number|string} args.womId - one of the caller's characters
 * @param {string} args.toPath - "skiller" or "fighter"
 * @param {string} [args.note]
 * @param {string} args.channelId - the staff channel
 * @param {Function} args.postMessage - (channelId, message) => Discord message
 * @returns {Promise<{ wom_id: number, to_path: string, requested_at: string }>}
 * @throws {SwitchError} with a message fit to show the member
 */
async function requestPathSwitch({ supabase, authUser, womId, toPath, note, channelId, postMessage, now = Date.now() }) {
  const id = Number(womId);
  if (!Number.isInteger(id) || id <= 0) throw new SwitchError('Choose a character.', 400);
  if (!Object.hasOwn(PATHS, String(toPath))) throw new SwitchError('Choose the Skiller Path or the Combat Path.', 400);
  const text = typeof note === 'string' ? note.trim() : '';
  if (text.length > NOTE_LIMIT) throw new SwitchError(`Keep your note to ${NOTE_LIMIT} characters.`, 400);

  // Accounts are created with users.id = auth user id; supabase_auth_id
  // covers accounts linked afterwards.
  const { data: users, error: userError } = await supabase
    .from('users')
    .select('id, username')
    .or(`id.eq.${authUser.id},supabase_auth_id.eq.${authUser.id}`)
    .limit(1);
  if (userError) throw userError;
  const user = users?.[0];

  const { data: member, error: memberError } = await supabase
    .from('members')
    .select('wom_id, name, womrole, current_lvl, current_xp, first_xp, ehb, left_date, claimed_by')
    .eq('wom_id', id)
    .maybeSingle();
  if (memberError) throw memberError;

  const { data: claims, error: claimError } = await supabase
    .from('player_claims')
    .select('user_id')
    .eq('wom_id', id);
  if (claimError) throw claimError;

  // A claim is a player_claims row or members.claimed_by, as in get_user_claims().
  const owns = user && member && (member.claimed_by === user.id || claims.some((c) => c.user_id === user.id));
  if (!owns) throw new SwitchError('That is not one of your characters.', 404);
  if (member.left_date) throw new SwitchError(`${member.name} is not in the clan at the moment.`, 409);

  const fromPath = rankPathOf(member.womrole);
  if (!fromPath) {
    throw new SwitchError(`${member.name}'s clan role is not on a rank path. Ask a staff member on Discord.`, 409);
  }
  if (fromPath === toPath) throw new SwitchError(`${member.name} is already on the ${PATHS[toPath].label}.`, 409);

  const row = await recordRequest({ supabase, womId: id, userId: user.id, toPath, now });
  try {
    await postMessage(channelId, renderPathSwitchAlert({ member, toPath, username: user.username, note: text }));
  } catch (error) {
    console.error('path switch request not posted:', error?.message || error);
    await forgetRequest(supabase, row);
    throw new SwitchError('Your request did not reach Discord. Try again in a few minutes.', 502);
  }
  await markPosted(supabase, row);
  return { wom_id: row.wom_id, to_path: row.to_path, requested_at: row.requested_at };
}

module.exports = { requestPathSwitch, renderPathSwitchAlert, SwitchError, WAIT_DAYS, NOTE_LIMIT };
