/**
 * Post a sample of each staff-channel alert to the bot-test channel, so a
 * change to how they look can be checked in Discord before it goes live:
 *
 *   - a claim request (netlify/functions/utils/claimRequestAlert.cjs)
 *   - a RuneWatch alert (scripts/sync-tasks/runewatch-check.cjs)
 *   - a rank-up alert (scripts/sync-tasks/rank-up-alerts.cjs)
 *   - a rank path switch request (netlify/functions/utils/pathSwitch.cjs)
 *
 * Made-up names only. Touches no database.
 *
 * Env: DISCORD_BOT_TOKEN, DISCORD_TEST_CHANNEL_ID.
 * Run by the Staff Alerts Test workflow.
 */

const { postMessage } = require('../comp-polls/discord.cjs');
const { renderClaimRequestAlert } = require('../../netlify/functions/utils/claimRequestAlert.cjs');
const { renderRunewatchAlert } = require('./runewatch-check.cjs');
const { renderRankUpAlert } = require('./rank-up-alerts.cjs');
const { renderPathSwitchAlert } = require('../../netlify/functions/utils/pathSwitch.cjs');

async function main() {
  const channelId = process.env.DISCORD_TEST_CHANNEL_ID;
  if (!channelId) throw new Error('DISCORD_TEST_CHANNEL_ID is not set');

  await postMessage(
    channelId,
    renderClaimRequestAlert({
      request: { rsn: 'Test Main', message: 'This is my main account.\nMy alt is Test Alt.' },
      username: 'test_user',
    })
  );
  await postMessage(channelId, renderRunewatchAlert(['Test Player', 'big_test']));
  await postMessage(
    channelId,
    renderRankUpAlert([
      { name: 'Test Fighter', from: 'leader', to: 'supervisor', type: 'fighter', stat: '512 EHB' },
      { name: 'Test Skiller', from: 'ruby', to: 'diamond', type: 'skiller', stat: '41.2M clan XP' },
    ])
  );
  await postMessage(
    channelId,
    renderPathSwitchAlert({
      member: { name: 'Test Main', womrole: 'ruby', current_lvl: 1950, current_xp: 65100000, first_xp: 40000000, ehb: 312.4 },
      toPath: 'fighter',
      username: 'test_user',
      note: 'I mostly boss these days.',
    })
  );
  console.log(`Posted a sample claim request, RuneWatch, rank-up and path switch alert to ${channelId}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
