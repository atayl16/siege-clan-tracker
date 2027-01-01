/**
 * One of the caller's own characters, with their site account.
 *
 * A claim is a player_claims row or members.claimed_by, as in
 * get_user_claims(). Accounts are created with users.id = auth user id;
 * supabase_auth_id covers accounts linked afterwards.
 *
 * @param {object} args
 * @param {object} args.supabase - service-role client
 * @param {{ id: string }} args.authUser - the caller, from supabase.auth.getUser(token)
 * @param {number} args.womId
 * @param {string} args.columns - members columns to read; claimed_by is added
 * @returns {Promise<{ user: { id: string, username: string }, member: object } | null>}
 *   null when it is not theirs, or does not exist
 */
async function ownedCharacter({ supabase, authUser, womId, columns }) {
  const { data: users, error: userError } = await supabase
    .from('users')
    .select('id, username')
    .or(`id.eq.${authUser.id},supabase_auth_id.eq.${authUser.id}`)
    .limit(1);
  if (userError) throw userError;
  const user = users?.[0];

  const { data: member, error: memberError } = await supabase
    .from('members')
    .select(`${columns}, claimed_by`)
    .eq('wom_id', womId)
    .maybeSingle();
  if (memberError) throw memberError;

  const { data: claims, error: claimError } = await supabase
    .from('player_claims')
    .select('user_id')
    .eq('wom_id', womId);
  if (claimError) throw claimError;

  const owns = user && member && (member.claimed_by === user.id || claims.some((c) => c.user_id === user.id));
  return owns ? { user, member } : null;
}

module.exports = { ownedCharacter };
