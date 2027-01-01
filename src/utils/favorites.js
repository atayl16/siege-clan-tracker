import { bossMetrics } from "../components/MetricIcon";
import { calendarDay, formatDate } from "./dates";

/**
 * Showing members' favorites (useFavorites): which icon goes with one, its
 * date, and the order they are listed in.
 */

const BOSSES = new Set(bossMetrics);

// Collection log pages not named after the boss or activity whose icon fits.
const SOURCE_METRIC = {
  "Callisto and Artio": "callisto",
  "Dagannoth Kings": "dagannoth_rex",
  "The Fight Caves": "tztok_jad",
  "Fortis Colosseum": "sol_heredit",
  "The Inferno": "tzkal_zuk",
  "The Mad Angel": "mad_angel",
  "Moons of Peril": "lunar_chests",
  "The Nightmare": "nightmare",
  "Royal Titans": "the_royal_titans",
  "Venenatis and Spindel": "venenatis",
  "Vet'ion and Calvar'ion": "vetion",
  "Guardians of the Rift": "guardians_of_the_rift",
  "Last Man Standing": "last_man_standing",
  "Soul Wars": "soul_wars_zeal",
  Slayer: "slayer",
  "Shared Treasure Trail Rewards": "clue_scrolls_all",
  "Scroll Cases": "clue_scrolls_all",
};

// Wise Old Man metrics with no icon of their own.
const PLAIN_METRIC = { combat: "attack", ehp: "overall", ehb: "overall" };

/** The icon for a collection log page, as a MetricIcon metric. */
export function sourceMetric(source) {
  if (Object.hasOwn(SOURCE_METRIC, source ?? "")) return SOURCE_METRIC[source];
  const clue = /^(\w+) Treasure Trails/.exec(source ?? "");
  if (clue) return `clue_scrolls_${clue[1].toLowerCase()}`;
  const metric = String(source ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "_");
  return BOSSES.has(metric) ? metric : "collections_logged";
}

/** The icon for a favorite, as a MetricIcon metric. */
export function favoriteMetric({ kind, metric, source }) {
  if (kind === "milestone" && metric) return PLAIN_METRIC[metric] ?? metric;
  return sourceMetric(source);
}

/** "22 Nov 2026", or "" without a date. A day the member typed is a calendar day. */
export function favoriteDate({ achieved_at: at, date_by_member: byMember }) {
  return formatDate(byMember ? calendarDay(at) : at);
}

/** Newest first; those without a date last, latest picked first. */
export function newestFirst(favorites) {
  const time = (value) => (value ? new Date(value).getTime() : 0);
  return [...favorites].sort(
    (a, b) => time(b.achieved_at) - time(a.achieved_at) || time(b.picked_at) - time(a.picked_at)
  );
}
