/**
 * A character's drops to pick a favorite from, out of two RuneProfile
 * answers: the collection log (every item, no dates) and the character's
 * activity (dated, but only since they started using the plugin).
 */

// Collection log pages that collect items from everywhere, so they do not say
// where one came from. Slayer is only worth naming when nothing else is: most
// of its items have their boss's page too.
const NOT_A_SOURCE = new Set(['All Pets', 'Miscellaneous']);
const LAST_RESORT = 'Slayer';

// A new item worth a lot is logged twice within moments: as a new collection
// log item and as a valuable drop.
const SAME_DROP_MS = 5 * 60 * 1000;

const utc = (createdAt) => Date.parse(`${String(createdAt).replace(' ', 'T').replace(/Z$/, '')}Z`);

/**
 * @param {{ tabs?: Array<object> }|null} log - /accounts/{name}/collection-log
 * @param {Array<object>} activities - new_item_obtained and valuable_drop, newest first
 * @returns {Array<{ id: number, name: string, at: string|null, pages: string[] }>}
 *   each dated drop, newest first, then the items whose first drop has no
 *   date, A to Z. pages: where it can come from; empty when the log does not say.
 */
export function buildDrops(log, activities) {
  const items = new Map();
  for (const page of (log?.tabs ?? []).flatMap((tab) => tab.pages ?? [])) {
    for (const { id, name, quantity } of page.items ?? []) {
      const item = items.get(id) ?? { name, pages: [], owned: false };
      if (!NOT_A_SOURCE.has(page.name)) item.pages.push(page.name);
      if (quantity > 0) item.owned = true;
      items.set(id, item);
    }
  }
  const pagesOf = (id) => {
    const pages = items.get(id)?.pages ?? [];
    return pages.length > 1 ? pages.filter((p) => p !== LAST_RESORT) : pages;
  };

  const dated = [];
  const firstIsDated = new Set();
  for (const a of activities) {
    const id = a.data?.itemId;
    const name = a.enriched?.itemName ?? items.get(id)?.name;
    if (!id || !name || !a.createdAt) continue;
    if (a.type === 'new_item_obtained') firstIsDated.add(id);
    const time = utc(a.createdAt);
    if (dated.some((d) => d.id === id && Math.abs(utc(d.at) - time) < SAME_DROP_MS)) continue;
    dated.push({ id, name, at: a.createdAt, pages: pagesOf(id) });
  }

  const undated = [...items]
    .filter(([id, item]) => item.owned && !firstIsDated.has(id))
    .map(([id, item]) => ({ id, name: item.name, at: null, pages: pagesOf(id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...dated, ...undated];
}
