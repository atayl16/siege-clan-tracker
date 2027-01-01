const { createClient } = require('@supabase/supabase-js');
const fetch = require('node-fetch');
require('dotenv').config();

// Initialize Supabase client
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// WOM API configuration
const WOM_API_KEY = process.env.WOM_API_KEY || process.env.REACT_APP_WOM_API_KEY;
const WOM_GROUP_ID = process.env.WOM_GROUP_ID || process.env.REACT_APP_WOM_GROUP_ID;
const WOM_VERIFICATION_CODE = process.env.WOM_VERIFICATION_CODE;
const WOM_API_BASE = 'https://api.wiseoldman.net/v2';

// Helper function to add delay with exponential backoff
/**
 * Members whose stored rank differs from their rank in the WOM group.
 *
 * Ranks are copied on every run, for every member, from the group data the
 * run already fetched. The per-member refresh below only covers a quarter
 * of the clan each hour, and only writes when XP, level or EHB changed, so
 * a member promoted while not gaining XP used to keep their old rank here
 * for good. That stale rank made the rank-up alert announce promotions that
 * had already happened.
 *
 * @param {Array<{ wom_id: number, womrole: string|null }>} existingMembers
 * @param {Map<number, { womrole: string|null }>} womIdsMap
 * @returns {Array<{ wom_id: number, from: string|null, to: string }>}
 */
function rankChanges(existingMembers, womIdsMap) {
  const changes = [];
  for (const member of existingMembers) {
    const role = womIdsMap.get(member.wom_id)?.womrole;
    if (role && role !== member.womrole) changes.push({ wom_id: member.wom_id, from: member.womrole ?? null, to: role });
  }
  return changes;
}

// A member missing from the WOM group is marked as left (left_date) straight
// away, which hides them and stops the award jobs counting them. Their row is
// deleted once they have been gone this long, so a mistaken kick or a bad
// group sync can still be undone by putting them back in the group.
// remove_departed_member() (migration 20261125000001) enforces the same 7 days.
const DEPARTED_GRACE_DAYS = 7;

/**
 * Former members whose rows can be deleted: marked as left at least
 * DEPARTED_GRACE_DAYS ago and still not in the WOM group. Anyone in the group
 * is kept whatever their left_date says: they rejoined, and the rejoin step
 * reactivates them.
 *
 * @param {Array<{ wom_id: number, active: boolean|null, left_date: string|null }>} existingMembers
 * @param {Map<number, object>} womIdsMap
 * @param {Date} [now]
 */
function departedToRemove(existingMembers, womIdsMap, now = new Date()) {
  const cutoff = now.getTime() - DEPARTED_GRACE_DAYS * 24 * 60 * 60 * 1000;
  return existingMembers.filter(m =>
    m.left_date &&
    m.active !== true &&
    !womIdsMap.has(m.wom_id) &&
    Date.parse(m.left_date) <= cutoff
  );
}

/** A name the way WOM compares them: lower case, with _ and - read as spaces. */
function womUsername(name) {
  return String(name ?? '').trim().toLowerCase().replace(/[-_\s]/g, ' ');
}

/**
 * A name change WOM has not decided on yet, from this former member to someone
 * in the group now. Until WOM approves it, the new name is a separate player
 * with a new ID, so a member who only changed their name looks like one who
 * left and one who joined. Deleting the old row would lose their Siege Score,
 * claim and goals; on approval WOM goes back to the old ID, and the rejoin
 * step brings the old row back.
 *
 * @param {{ wom_id: number }} member
 * @param {Array<{ playerId: number, newName: string, status: string }>} nameChanges
 * @param {Map<string, object>} womNamesMap current group members by WOM username
 * @returns {object|null}
 */
function pendingRenameInGroup(member, nameChanges, womNamesMap) {
  return nameChanges.find(c =>
    c.status === 'pending' &&
    Number(c.playerId) === Number(member.wom_id) &&
    womNamesMap.has(womUsername(c.newName))
  ) ?? null;
}

/**
 * Add a merged record's Siege Score to the record that was kept. Only writes
 * over the score it read, and tries again if an award or an admin changed it
 * in between.
 *
 * @returns {Promise<number>} the new score. Throws if it could not be written.
 */
async function addSiegeScore(db, womId, points) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: row, error: readError } = await db
      .from('members')
      .select('siege_score')
      .eq('wom_id', womId)
      .single();
    if (readError) throw new Error(readError.message);

    const newScore = (row.siege_score ?? 0) + points;
    const update = db.from('members').update({ siege_score: newScore }).eq('wom_id', womId);
    const { data: written, error: writeError } = await (row.siege_score === null
      ? update.is('siege_score', null)
      : update.eq('siege_score', row.siege_score)
    ).select('wom_id');
    if (writeError) throw new Error(writeError.message);
    if (written.length > 0) return newScore;
  }
  throw new Error('the score kept changing');
}

/**
 * Point everything tied to a duplicate record at the record that is kept: its
 * claim, and the claim code, claim requests, goals and favorite that go with it. The
 * database will not delete a member these still point at. Safe to repeat.
 *
 * @returns {Promise<boolean>} false, with nothing changed, if two different
 *   people claimed the two records. Throws if something could not be moved.
 */
async function moveClaim(db, fromId, toId) {
  const { data: claims, error: readError } = await db
    .from('player_claims')
    .select('user_id, wom_id')
    .in('wom_id', [fromId, toId]);
  if (readError) throw new Error(readError.message);

  // Claims made the old way are in members.claimed_by (see get_user_claims).
  const { data: members, error: memberError } = await db
    .from('members')
    .select('wom_id, claimed_by')
    .in('wom_id', [fromId, toId]);
  if (memberError) throw new Error(memberError.message);

  const claimsOn = id => claims.filter(c => Number(c.wom_id) === Number(id)).map(c => c.user_id);
  const oldClaimOn = id => members.find(m => Number(m.wom_id) === Number(id))?.claimed_by ?? null;
  const ownersOf = id => [...claimsOn(id), oldClaimOn(id)].filter(Boolean);
  const keptOwners = ownersOf(toId);
  if (ownersOf(fromId).some(user => keptOwners.some(owner => owner !== user))) return false;

  if (claimsOn(toId).length > 0) {
    // The same person claimed both, so the second claim is not needed.
    const { error } = await db.from('player_claims').delete().eq('wom_id', fromId);
    if (error) throw new Error(error.message);
  }
  // The claim moves before anything else. If someone claimed the kept record
  // since the check above, the database refuses a second owner
  // (player_claims_one_owner), and nothing has changed yet.
  const { error: claimError } = await db.from('player_claims').update({ wom_id: toId }).eq('wom_id', fromId);
  if (claimError?.code === '23505') return false;
  if (claimError) throw new Error(`player_claims: ${claimError.message}`);

  if (oldClaimOn(fromId) && !oldClaimOn(toId)) {
    const { error } = await db.from('members').update({ claimed_by: oldClaimOn(fromId) }).eq('wom_id', toId);
    if (error) throw new Error(`claimed_by: ${error.message}`);
  }
  for (const table of ['claim_codes', 'claim_requests', 'user_goals']) {
    const { error } = await db.from(table).update({ wom_id: toId }).eq('wom_id', fromId);
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  // Deleting the duplicate would take its favorite with it. One favorite per
  // character: if the kept record has its own (23505), that one stays. The
  // other two codes mean the table is not there yet.
  const { error: favoriteError } = await db.from('member_favorites').update({ wom_id: toId }).eq('wom_id', fromId);
  if (favoriteError && !['23505', '42P01', 'PGRST205'].includes(favoriteError.code)) {
    throw new Error(`member_favorites: ${favoriteError.message}`);
  }
  return true;
}

// The lines this sync writes in a member's notes.
const AUTO_NOTES = [
  /^Automatically marked inactive - no longer in WOM group as of \S+$/,
  /^Rejoined \d{4}-\d{2}-\d{2}, previously left \S+$/,
];

/** A member's notes without the sync's own lines. */
function writtenNotes(notes) {
  return (notes ?? '').split('\n').filter(l => !AUTO_NOTES.some(pattern => pattern.test(l))).join('\n').trim();
}

/**
 * A member's notes with one of the sync's own lines added at the end. It
 * replaces the last line of the same kind, so the notes do not grow each time
 * someone leaves and comes back. Everything else is kept.
 */
function withAutoNote(notes, line) {
  if (!notes?.trim()) return line;
  const kind = AUTO_NOTES.find(pattern => pattern.test(line));
  return [...notes.split('\n').filter(l => !kind?.test(l)), line].join('\n');
}

/**
 * Whether the group WOM returned looks whole. A short or empty list from an
 * API fault would otherwise mark most of the clan as left, and could get a
 * member who has just rejoined deleted.
 *
 * @param {Array<object>} womMembers
 * @param {Array<{ active: boolean|null }>} existingMembers
 */
function groupLooksComplete(womMembers, existingMembers) {
  const activeCount = existingMembers.filter(m => m.active).length;
  return womMembers.length >= activeCount / 2;
}

async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Helper function for API requests with retry logic
async function fetchWithRetry(url, options = {}, retries = 3, initialBackoff = 2000) {
  let lastError;
  let backoff = initialBackoff;
  
  // Ensure headers include API key
  const headers = {
    ...options.headers,
    'x-api-key': WOM_API_KEY
  };
  
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, { ...options, headers });
      
      if (response.status === 429) {
        console.log(`Rate limit hit on attempt ${attempt + 1}. Backing off for ${backoff}ms...`);
        await delay(backoff);
        // Exponential backoff
        backoff *= 2;
        continue;
      }
      
      if (response.ok) {
        return await response.json();
      } else {
        const errorText = await response.text();
        throw new Error(`Request failed with status ${response.status}: ${errorText}`);
      }
    } catch (err) {
      lastError = err;
      
      if (attempt < retries) {
        console.log(`Request failed (attempt ${attempt + 1}/${retries + 1}). Retrying in ${backoff}ms...`);
        await delay(backoff);
        // Exponential backoff
        backoff *= 2;
      }
    }
  }
  
  throw lastError || new Error('Request failed after multiple retries');
}

// Ask WOM to refresh its cached stats for any group member whose data is
// older than 24h. Without this, our sync only ever pulls whatever WOM
// happens to have cached — which drifts as OSRS hiscores change.
// Runs before the read so the refreshed stats are available by the next run.
// Best-effort: logs and returns on missing code or API error.
async function triggerGroupUpdateAll() {
  if (!WOM_VERIFICATION_CODE) {
    console.log('Skipping group update-all: WOM_VERIFICATION_CODE not set.');
    return;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`${WOM_API_BASE}/groups/${WOM_GROUP_ID}/update-all`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': WOM_API_KEY,
      },
      body: JSON.stringify({ verificationCode: WOM_VERIFICATION_CODE }),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    const message = body.message || '(no message)';
    // WOM returns 400 with "no outdated members (updated over 24h ago)" when
    // everyone's stats are already fresh — treat that as a no-op, not a failure.
    // String match is fragile: if WOM rewords this message, re-check the regex.
    const noop = response.status === 400 && /no outdated members/i.test(message);
    if (response.ok || noop) {
      console.log(`WOM group update-all: ${message}`);
    } else {
      console.log(`WOM group update-all failed (${response.status}): ${message}`);
    }
  } catch (err) {
    // node-fetch reports our own abort as "The user aborted a request",
    // which reads like someone cancelled the job. Say what happened.
    const reason = err.name === 'AbortError' ? 'timed out after 10s' : err.message;
    console.log(`WOM group update-all skipped: ${reason}. The member sync continues.`);
  } finally {
    clearTimeout(timeout);
  }
}

// Main function to sync WOM members
async function syncWomMembers() {
  try {
    console.log("🔄 Starting optimized WOM member sync...");
    
    // Log environment variables status (without revealing values)
    console.log('Environment check:');
    console.log(`- SUPABASE_URL: ${process.env.SUPABASE_URL ? 'Set ✓' : 'Missing ❌'}`);
    console.log(`- SUPABASE_SERVICE_ROLE_KEY: ${process.env.SUPABASE_SERVICE_ROLE_KEY ? 'Set ✓' : 'Missing ❌'}`);
    console.log(`- WOM_API_KEY: ${WOM_API_KEY ? 'Set ✓' : 'Missing ❌'}`);
    console.log(`- WOM_GROUP_ID: ${WOM_GROUP_ID ? 'Set ✓' : 'Missing ❌'}`);
    console.log(`- WOM_VERIFICATION_CODE: ${WOM_VERIFICATION_CODE ? 'Set ✓' : 'Missing (update-all will be skipped)'}`);
    
    // Check if we have all required environment variables
    if (!WOM_GROUP_ID) {
      throw new Error('WOM_GROUP_ID is missing. Please check environment variables.');
    }
    
    console.log(`Using WOM Group ID: ${WOM_GROUP_ID}`);

    // Trigger a refresh of WOM's own cache before we read from it.
    await triggerGroupUpdateAll();

    // Fetch current WOM group members with proper API key authentication
    console.log("Fetching current WOM group members...");
    const groupData = await fetchWithRetry(`${WOM_API_BASE}/groups/${WOM_GROUP_ID}?includeMemberships=true`);
    
    // Check if we got memberships from the API
    if (!groupData.memberships || !Array.isArray(groupData.memberships)) {
      throw new Error(`Invalid group data structure. Expected memberships array, got: ${JSON.stringify(Object.keys(groupData))}`);
    }
    
    // Extract all current WOM members
    const womMembers = groupData.memberships
      .filter(membership => membership.player && membership.player.username)
      .map(membership => ({
        wom_id: membership.playerId,
        wom_name: membership.player.username.toLowerCase(), // Store lowercase for easier comparison
        display_name: membership.player.displayName || membership.player.username,
        womrole: membership.role || null,
        build: membership.player.build || null,
        joined_group_at: membership.createdAt || null, // When player joined the clan group
      }));
    
    console.log(`Found ${womMembers.length} members in WOM group`);
    
    // Create maps for quick lookups
    const womIdsMap = new Map(womMembers.map(m => [m.wom_id, m]));
    const womNamesMap = new Map(womMembers.map(m => [m.wom_name, m]));
    
    // OPTIMIZATION 1: Get the last sync time to optimize processing
    const { data: syncInfo } = await supabase
      .from("sync_logs")
      .select("last_sync")
      .eq("type", "wom_members")
      .order("last_sync", { ascending: false })
      .limit(1)
      .single();
    
    const lastSyncTime = syncInfo?.last_sync || new Date(0).toISOString();
    console.log(`Last sync time: ${lastSyncTime}`);
    
    // OPTIMIZATION 2: Prioritize different operations per run
    const currentHour = new Date().getHours();
    
    // Get our existing members from the database
    console.log("Fetching existing members from database...");
    const { data: existingMembers, error: fetchError } = await supabase
      .from("members")
      .select("wom_id, wom_name, name, first_xp, first_lvl, join_date, name_history, updated_at, active, current_xp, current_lvl, ehb, womrole, left_date, notes, player_type, build");
    
    if (fetchError) throw new Error(`Failed to fetch members: ${fetchError.message}`);
    
    // Create a map for our members for easier lookup
    const existingMembersMap = new Map(existingMembers.map(m => [m.wom_id, m]));

    // Copy every member's rank from the group data (see rankChanges).
    const changedRanks = rankChanges(existingMembers, womIdsMap);
    for (const change of changedRanks) {
      const { error: rankError } = await supabase
        .from('members')
        .update({ womrole: change.to })
        .eq('wom_id', change.wom_id);
      if (rankError) {
        console.error(`Error updating rank for ${change.wom_id}:`, rankError);
      } else {
        existingMembersMap.get(change.wom_id).womrole = change.to;
        console.log(`Rank for ${change.wom_id}: ${change.from || 'none'} -> ${change.to}`);
      }
    }
    console.log(`Updated ${changedRanks.length} rank(s) from WOM`);
    
    // Process new members (those in WOM but not in our database)
    const newMembers = womMembers.filter(m => !existingMembersMap.has(m.wom_id));
    console.log(`Found ${newMembers.length} new members to add`);
    
    // Nobody is marked as left or deleted on the strength of a group list that
    // looks cut short (see groupLooksComplete).
    const groupComplete = groupLooksComplete(womMembers, existingMembers);
    if (!groupComplete) {
      console.warn(`WOM group has only ${womMembers.length} members, under half of the active members here. Skipping leavers this run.`);
    }

    // Process missing members (those in our DB but no longer in WOM) - limit to 10 per run
    const missingMembers = groupComplete
      ? existingMembers.filter(m => m.active && !womIdsMap.has(m.wom_id)).slice(0, 10)
      : [];
    console.log(`Processing ${missingMembers.length} missing members (limited to 10 per run)`);

    // Process rejoined members: marked as left, but back in the WOM group within
    // DEPARTED_GRACE_DAYS. The add-new path skips them (their wom_id exists) and
    // the missing-member path skips them (active=false), so without this they
    // would stay hidden. After the grace period their row is gone, and a rejoin
    // comes in through the add-new path as a new member.
    const rejoinedMembers = existingMembers.filter(
      m => m.left_date && womIdsMap.has(m.wom_id)
    );
    console.log(`Processing ${rejoinedMembers.length} rejoined members`);

    // Former members to delete (see departedToRemove).
    const departedMembers = groupComplete ? departedToRemove(existingMembers, womIdsMap) : [];
    console.log(`Found ${departedMembers.length} former members gone ${DEPARTED_GRACE_DAYS}+ days to remove`);
    
    // Track results
    let addedCount = 0;
    let updatedCount = 0;
    let deactivatedCount = 0;
    let nameUpdatesCount = 0;
    let rejoinedCount = 0;
    let removedCount = 0;
    let errorCount = 0;
    
    // Process new members - limit to 10 per run
    const addedMembers = [];
    if (newMembers.length > 0) {
      console.log(`Processing ${Math.min(10, newMembers.length)} new members`);
      
      // Process in small batches (3 at a time) to balance throughput vs. rate limits
      for (let i = 0; i < Math.min(10, newMembers.length); i += 3) {
        const batch = newMembers.slice(i, i + 3);
        
        await Promise.all(batch.map(async (member) => {
          try {
            console.log(
              `Requesting WOM update for new member ${member.wom_name}`
            );
            try {
              await fetchWithRetry(
                `${WOM_API_BASE}/players/${member.wom_name}/update`,
                { method: "POST" }
              );
              // Add a small delay to allow WOM to process the update
              await delay(2000);
            } catch (updateErr) {
              console.log(
                `Couldn't update ${member.wom_name}: ${updateErr.message}`
              );
            }
            console.log(`Fetching data for new member ${member.wom_name}`);
            const playerData = await fetchWithRetry(`${WOM_API_BASE}/players/id/${member.wom_id}`);
            
            // Process and insert new member
            const latestSnapshot = playerData.latestSnapshot?.data;
            const newMemberData = {
              wom_id: member.wom_id,
              name: playerData.displayName || member.display_name,
              wom_name: member.wom_name,
              current_lvl: latestSnapshot?.skills?.overall?.level || 1,
              current_xp: latestSnapshot?.skills?.overall?.experience || 0,
              first_xp: latestSnapshot?.skills?.overall?.experience || 0,
              first_lvl: latestSnapshot?.skills?.overall?.level || 1,
              ehb: Math.round(
                playerData.latestSnapshot?.data?.computed?.ehb?.value || 0
              ),
              womrole: member.womrole,
              build: member.build || "main",
              player_type: playerData.type || "regular",
              siege_score: 0,
              active: true,
              join_date: member.joined_group_at || new Date().toISOString(),
              name_history: [],
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            };
            
            const { error } = await supabase.from("members").insert([newMemberData]);
            
            if (error) {
              console.error(`Error adding new member ${member.wom_name}:`, error);
              errorCount++;
            } else {
              console.log(`Added new member ${member.wom_name}`);
              addedCount++;
              addedMembers.push(newMemberData);
            }
          } catch (err) {
            console.error(`Exception adding new member ${member.wom_name}:`, err);
            errorCount++;
          }
        }));
        
        // Delay between batches to avoid rate limiting
        await delay(1000);
      }
    }
    
    // Process missing members (potentially renamed or left)
    const unmergedIds = new Set(); // duplicates whose claim could not be moved
    for (const member of missingMembers) {
      const memberName = member.name || member.wom_name || `ID ${member.wom_id}`;
      
      // The same player under another ID, or someone who left? Only an exact
      // name match says it is the same player. When WOM approves a name change
      // it goes back to the old ID, so the one that goes missing is the
      // temporary ID, whose row already has the new name. A similar name can be
      // someone else's, and a change WOM has not approved can still be denied,
      // so those members are marked as left (see pendingRenameInGroup).
      const nameMatch = womNamesMap.get(womUsername(member.name));
      if (nameMatch) {
        console.log(`Found exact name match for "${memberName}": WOM ID ${nameMatch.wom_id}`);

        // Check if this WOM ID already exists in our database, or was added
        // earlier in this run
        const duplicateCheck = [...existingMembers, ...addedMembers].find(m => m.wom_id === nameMatch.wom_id);
        
        if (duplicateCheck) {
          console.log(`Found duplicate record situation: "${memberName}" (ID: ${member.wom_id}) and "${duplicateCheck.name}" (ID: ${duplicateCheck.wom_id})`);
          
          // Determine which record to keep - prefer the one with most recent activity
          const oldRecord = member;
          const newRecord = duplicateCheck;
          
          console.log(`Merging records for name change: "${oldRecord.name}" → "${newRecord.name}"`);

          // The claim goes first. If it cannot move, the old record cannot be
          // deleted either, so leave both records as they are.
          try {
            if (!await moveClaim(supabase, oldRecord.wom_id, newRecord.wom_id)) {
              console.error(`Did not merge ${oldRecord.wom_id} into ${newRecord.wom_id}: two different people have claimed them. Remove one claim, and the next run merges them.`);
              unmergedIds.add(oldRecord.wom_id);
              errorCount++;
              continue;
            }
          } catch (claimError) {
            console.error(`Could not move the claim from ${oldRecord.wom_id} to ${newRecord.wom_id}; the next run tries again:`, claimError);
            unmergedIds.add(oldRecord.wom_id);
            errorCount++;
            continue;
          }

          // Merge important data from old record to new record
          const mergeData = {};
          
          // Take the older join_date if available
          if (oldRecord.join_date && (!newRecord.join_date || new Date(oldRecord.join_date) < new Date(newRecord.join_date))) {
            mergeData.join_date = oldRecord.join_date;
          }
          
          // Take the lower first_xp/first_lvl if available
          if (oldRecord.first_xp !== undefined && (newRecord.first_xp === undefined || oldRecord.first_xp < newRecord.first_xp)) {
            mergeData.first_xp = oldRecord.first_xp;
          }
          
          if (oldRecord.first_lvl !== undefined && (newRecord.first_lvl === undefined || oldRecord.first_lvl < newRecord.first_lvl)) {
            mergeData.first_lvl = oldRecord.first_lvl;
          }
          
          // Merge name histories
          const combinedHistory = [...(newRecord.name_history || [])];
          
          // Add old name if not in history
          if (oldRecord.name && !combinedHistory.includes(oldRecord.name)) {
            combinedHistory.push(oldRecord.name);
          }
          
          // Add all names from old record's history that aren't in the new history
          if (oldRecord.name_history && Array.isArray(oldRecord.name_history)) {
            oldRecord.name_history.forEach(name => {
              if (!combinedHistory.includes(name)) {
                combinedHistory.push(name);
              }
            });
          }
          
          if (combinedHistory.length > 0) {
            mergeData.name_history = combinedHistory;
          }
          
          // Copy what people wrote in the notes, unless an earlier run already
          // did. Not the sync's own lines: withAutoNote replaces those, and
          // the copy would no longer be recognised.
          const written = writtenNotes(oldRecord.notes);
          const oldNotes = `Previous notes from ${oldRecord.name}: ${written}`;
          if (written && !newRecord.notes?.includes(oldNotes)) {
            mergeData.notes = (newRecord.notes ? newRecord.notes + "\n\n" : "") + oldNotes;
          }
          
          // Add any other fields that should be preserved
          
          console.log(`Merging data from old record: ${JSON.stringify(mergeData)}`);
          
          // Update the new record with merged data
          if (Object.keys(mergeData).length > 0) {
            const { error: mergeError } = await supabase
              .from('members')
              .update({
                ...mergeData,
                updated_at: new Date().toISOString()
              })
              .eq('wom_id', newRecord.wom_id);
            
            if (mergeError) {
              // Keep the old record: its data is nowhere else yet.
              console.error(`Error merging data for "${newRecord.name}"; the next run tries again:`, mergeError);
              errorCount++;
              continue;
            }
            // The rejoin step below starts from this object.
            Object.assign(newRecord, mergeData);
            console.log(`Successfully merged data to "${newRecord.name}"`);
          }
          
          // Delete the old record since we've merged its data to the new one
          const { data: deletedRows, error: deleteError } = await supabase
            .from('members')
            .delete()
            .eq('wom_id', oldRecord.wom_id)
            .select('siege_score');
          
          if (deleteError) {
            console.error(`Error deleting old record "${oldRecord.name}":`, deleteError);
            errorCount++;
          } else {
            console.log(`Successfully deleted old record "${oldRecord.name}" after merging`);
            nameUpdatesCount++;

            // Points follow the player, but only once the old record is gone:
            // if its delete fails, the next run merges again, and points added
            // first would be added twice.
            const points = deletedRows?.[0]?.siege_score ?? 0;
            if (points !== 0) {
              try {
                const newScore = await addSiegeScore(supabase, newRecord.wom_id, points);
                console.log(`Moved ${points} Siege Score to ${newRecord.wom_id} (now ${newScore})`);
              } catch (scoreError) {
                console.error(`Could not move ${points} Siege Score from ${oldRecord.wom_id} to ${newRecord.wom_id}; add them by hand:`, scoreError);
                errorCount++;
              }
            }
          }
        }
        else {
          // Original code for updating the member with new WOM ID (when no duplicate exists)
          console.log(`Updating ${memberName} with new WOM ID: ${nameMatch.wom_id}`);
          
          // Get current name history or initialize empty array
          const nameHistory = member.name_history || [];
          
          // Add current name to history if not already there
          if (member.name && !nameHistory.includes(member.name)) {
            nameHistory.push(member.name);
          }
          
          const { error: updateError } = await supabase
            .from('members')
            .update({
              wom_id: nameMatch.wom_id,
              wom_name: nameMatch.wom_name,
              name: nameMatch.display_name,
              name_history: nameHistory,
              updated_at: new Date().toISOString()
            })
            .eq('wom_id', member.wom_id);
          
          if (updateError) {
            console.error(`Error updating "${memberName}" with new WOM ID:`, updateError);
            errorCount++;
          } else {
            console.log(`Successfully updated "${memberName}" → "${nameMatch.display_name}"`);
            nameUpdatesCount++;
          }
        }
      } else {
        // Left the clan: mark them as left. They are hidden from now on, and
        // their row is deleted after DEPARTED_GRACE_DAYS unless they rejoin.
        console.log(`Member "${memberName}" not found in WOM group - marking as inactive`);
        
        const { error: deactivateError } = await supabase
          .from('members')
          .update({
            active: false,
            left_date: new Date().toISOString(),
            notes: withAutoNote(member.notes, `Automatically marked inactive - no longer in WOM group as of ${new Date().toISOString()}`),
            updated_at: new Date().toISOString()
          })
          .eq('wom_id', member.wom_id);
          
        if (deactivateError) {
          console.error(`Error marking "${memberName}" as inactive:`, deactivateError);
          errorCount++;
        } else {
          console.log(`Successfully marked "${memberName}" as inactive`);
          deactivatedCount++;
        }
      }
    }

    // Process rejoined members - refresh data and reactivate
    if (rejoinedMembers.length > 0) {
      const today = new Date().toISOString().split('T')[0];

      for (let i = 0; i < rejoinedMembers.length; i += 3) {
        const batch = rejoinedMembers.slice(i, i + 3);

        await Promise.all(batch.map(async (member) => {
          const womMember = womIdsMap.get(member.wom_id);
          try {
            // The stats refresh is best-effort: the reactivation below must be
            // written even if it fails. A row left marked as left keeps its
            // old left_date, so a member who rejoined and then left again
            // could be deleted with no fresh grace period.
            let playerData = null;
            try {
              playerData = await fetchWithRetry(`${WOM_API_BASE}/players/id/${member.wom_id}`);
            } catch (fetchErr) {
              console.error(`Could not refresh stats for rejoined member ${member.name}; reactivating with stored stats:`, fetchErr);
            }
            const snap = playerData?.latestSnapshot?.data;

            const newName = playerData?.displayName || womMember.display_name;
            const newWomName = (playerData?.username || womMember.wom_name).toLowerCase();

            const nameHistory = Array.isArray(member.name_history) ? [...member.name_history] : [];
            if (member.name && member.name !== newName && !nameHistory.includes(member.name)) {
              nameHistory.push(member.name);
            }

            const leftDateStr = member.left_date ? member.left_date.split('T')[0] : 'unknown';
            const notes = withAutoNote(member.notes, `Rejoined ${today}, previously left ${leftDateStr}`);

            const updateData = {
              active: true,
              left_date: null,
              name: newName,
              wom_name: newWomName,
              name_history: nameHistory,
              current_xp: snap?.skills?.overall?.experience ?? member.current_xp ?? 0,
              current_lvl: snap?.skills?.overall?.level ?? member.current_lvl ?? 1,
              ehb: Math.round(snap?.computed?.ehb?.value ?? member.ehb ?? 0),
              womrole: womMember?.womrole ?? member.womrole ?? null,
              build: womMember?.build ?? member.build ?? 'main',
              player_type: playerData?.type ?? member.player_type ?? 'regular',
              notes,
              updated_at: new Date().toISOString(),
            };

            const { error: rejoinError } = await supabase
              .from('members')
              .update(updateData)
              .eq('wom_id', member.wom_id);

            if (rejoinError) {
              console.error(`Error reactivating rejoined member ${member.name}:`, rejoinError);
              errorCount++;
            } else {
              console.log(`Reactivated rejoined member: "${member.name}" → "${newName}"`);
              rejoinedCount++;
            }
          } catch (err) {
            console.error(`Exception reactivating rejoined member ${member.name}:`, err);
            errorCount++;
          }
        }));

        await delay(1000);
      }
    }

    // Delete former members. The database re-checks the left_date rule, so a
    // mistake here cannot delete a current member. Stop at the first error:
    // if the function is missing (migration not applied yet) every call would
    // fail the same way, and the next run tries again.
    for (const member of departedMembers) {
      const memberName = member.name || member.wom_name || `ID ${member.wom_id}`;

      // Keep anyone whose name change is waiting on WOM (see
      // pendingRenameInGroup). If WOM cannot say, delete nobody this run.
      try {
        const query = new URLSearchParams({ username: member.wom_name || member.name || '', status: 'pending', limit: '20' });
        const nameChanges = await fetchWithRetry(`${WOM_API_BASE}/names?${query}`);
        if (!Array.isArray(nameChanges)) throw new Error('WOM name changes response was not a list');
        const rename = pendingRenameInGroup(member, nameChanges, womNamesMap);
        if (rename) {
          console.log(`Kept former member "${memberName}": name change #${rename.id} to "${rename.newName}" is waiting on WOM`);
          continue;
        }
      } catch (renameError) {
        console.error(`Could not check name changes for former member "${memberName}"; they and the rest wait for the next run:`, renameError);
        errorCount++;
        break;
      }

      const { data: removed, error: removeError } = await supabase
        .rpc('remove_departed_member', { p_wom_id: member.wom_id });

      if (removeError) {
        console.error(`Error removing former member "${memberName}"; the rest wait for the next run:`, removeError);
        errorCount++;
        break;
      }
      if (removed) {
        console.log(`Removed former member "${memberName}" (left ${String(member.left_date).split('T')[0]})`);
        removedCount++;
      } else {
        console.log(`Kept "${memberName}": the database does not have them as left ${DEPARTED_GRACE_DAYS}+ days ago`);
      }
    }

    // Determine which existing members to update in this run
    // If we had new or missing members, those took priority. Duplicates that
    // could not be merged do not count: they can wait for staff for days, and
    // everyone else's stats must not wait with them.
    let membersToUpdate = [];

    if (newMembers.length > 0 || missingMembers.length > unmergedIds.size) {
      console.log("Prioritized new/missing member processing");
    } else {
      // Otherwise update a subset of existing members (25% each hour)
      const activeMembers = existingMembers.filter(m => m.active && !unmergedIds.has(m.wom_id));
      const bucketSize = Math.ceil(activeMembers.length / 4);
      const bucketIndex = currentHour % 4;

      membersToUpdate = activeMembers
        .filter((_, index) => Math.floor(index / bucketSize) === bucketIndex);

      console.log(`Updating subset of members (bucket ${bucketIndex+1}/4): ${membersToUpdate.length} members`);
    }

    // Process member updates if we have any
    if (membersToUpdate.length > 0) {
      console.log(`Processing updates for ${membersToUpdate.length} active members`);
      
      // Process in batches of 5 to balance throughput vs. rate limits
      for (let i = 0; i < membersToUpdate.length; i += 5) {
        const batch = membersToUpdate.slice(i, i + 5);
        
        await Promise.all(batch.map(async (member) => {
          try {
            console.log(`Fetching data for member ${member.name || member.wom_name}`);
            const playerData = await fetchWithRetry(`${WOM_API_BASE}/players/id/${member.wom_id}`);
            
            // Extract updated data
            const latestSnapshot = playerData.latestSnapshot?.data;
            const newXp = latestSnapshot?.skills?.overall?.experience || member.current_xp || 0;
            const newLevel = latestSnapshot?.skills?.overall?.level || member.current_lvl || 1;
            const newEhb = Math.round(playerData.latestSnapshot?.data?.computed?.ehb?.value || member.ehb || 0);
            
            // Check if anything meaningful has changed
            const usernameChanged = playerData.username && 
                                   playerData.username.toLowerCase() !== (member.wom_name || '').toLowerCase();
            const dataChanged = newXp !== member.current_xp || 
                               newLevel !== member.current_lvl || 
                               newEhb !== member.ehb;
            
            if (usernameChanged || dataChanged) {
              // Prepare update data
              const updateData = {
                current_lvl: newLevel,
                current_xp: newXp,
                ehb: newEhb,
                last_seen_date: new Date().toISOString(),
                updated_at: new Date().toISOString()
              };
              
              // Update role from WOM if available
              if (womIdsMap.has(member.wom_id)) {
                const womMember = womIdsMap.get(member.wom_id);
                if (womMember.womrole !== undefined) {
                  updateData.womrole = womMember.womrole;
                }
                if (
                  womMember.build !== undefined &&
                  womMember.build !== member.build
                ) {
                  updateData.build = womMember.build;
                  console.log(
                    `Updating build for ${member.name}: ${
                      member.build || "none"
                    } → ${womMember.build}`
                  );
                }
              }

              // Update player_type (ironman status) from individual player data
              if (playerData.type && playerData.type !== member.player_type) {
                updateData.player_type = playerData.type;
                console.log(
                  `Updating player_type for ${member.name}: ${
                    member.player_type || "none"
                  } → ${playerData.type}`
                );
              }
              
              // Handle username change if needed
              if (usernameChanged) {
                console.log(`Username changed for ${member.name}: ${member.wom_name} → ${playerData.username}`);
                
                // Get current name history or initialize empty array
                const nameHistory = Array.isArray(member.name_history) ? [...member.name_history] : [];
                
                // Add current name to history if not already there
                if (member.name && !nameHistory.includes(member.name)) {
                  nameHistory.push(member.name);
                }
                
                updateData.wom_name = playerData.username.toLowerCase();
                updateData.name = playerData.displayName || playerData.username;
                updateData.name_history = nameHistory;
              }
              
              // Update the member
              const { error } = await supabase
                .from("members")
                .update(updateData)
                .eq('wom_id', member.wom_id);
              
              if (error) {
                console.error(`Error updating member ${member.wom_id}:`, error);
                errorCount++;
              } else {
                updatedCount++;
              }
            }
          } catch (err) {
            console.error(`Error updating member ${member.wom_id}:`, err);
            errorCount++;
          }
        }));
        
        // Add a short delay between batches
        await delay(1000);
      }
    }
    
    // Update the sync log
    await supabase
      .from("sync_logs")
      .upsert({
        type: "wom_members",
        last_sync: new Date().toISOString(),
        details: JSON.stringify({
          added: addedCount,
          updated: updatedCount,
          deactivated: deactivatedCount,
          nameUpdates: nameUpdatesCount,
          rejoined: rejoinedCount,
          removed: removedCount,
          errors: errorCount
        })
      });

    console.log(`
Sync completed!
- Added: ${addedCount} new members
- Updated: ${updatedCount} existing members
- Name updates: ${nameUpdatesCount}
- Marked inactive: ${deactivatedCount}
- Rejoined: ${rejoinedCount}
- Removed (left ${DEPARTED_GRACE_DAYS}+ days ago): ${removedCount}
- Errors: ${errorCount}
    `);

    return {
      added: addedCount,
      updated: updatedCount,
      deactivated: deactivatedCount,
      nameUpdates: nameUpdatesCount,
      rejoined: rejoinedCount,
      removed: removedCount,
      errors: errorCount
    };
  } catch (err) {
    console.error('❌ Error in WOM sync:', err);
    throw err;
  }
}

// Run the main function if this script is executed directly
if (require.main === module) {
  console.log('🚀 Starting WOM member sync as standalone script');
  syncWomMembers()
    .then(results => {
      console.log('✅ WOM member sync completed successfully', results);
      process.exit(0);
    })
    .catch(err => {
      console.error('❌ WOM member sync failed:', err);
      process.exit(1);
    });
}

// Export the function for potential reuse in other scripts
module.exports = {
  syncWomMembers,
  rankChanges,
  departedToRemove,
  pendingRenameInGroup,
  addSiegeScore,
  withAutoNote,
  groupLooksComplete,
  DEPARTED_GRACE_DAYS,
};
