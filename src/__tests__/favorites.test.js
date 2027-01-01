import { describe, it, expect } from "vitest";
import { favoriteDate, favoriteMetric, newestFirst, sourceMetric } from "../utils/favorites";
import { bossMetrics } from "../components/MetricIcon";
import { formatDate } from "../utils/dates";

// Every Bosses and Raids page in RuneProfile's collection log, Jan 2027.
const BOSS_PAGES = [
  "Abyssal Sire", "Alchemical Hydra", "Amoxliatl", "Araxxor", "Barrows Chests", "Brutus", "Bryophyta",
  "Callisto and Artio", "Cerberus", "Chaos Elemental", "Chaos Fanatic", "Commander Zilyana", "Corporeal Beast",
  "Crazy Archaeologist", "Dagannoth Kings", "Deranged Archaeologist", "Doom of Mokhaiotl", "Duke Sucellus",
  "The Fight Caves", "Fortis Colosseum", "The Gauntlet", "General Graardor", "Giant Mole", "Grotesque Guardians",
  "Hespori", "The Hueycoatl", "The Inferno", "Kalphite Queen", "King Black Dragon", "Kraken", "Kree'arra",
  "K'ril Tsutsaroth", "The Leviathan", "The Mad Angel", "Maggot King", "Moons of Peril", "Nex", "The Nightmare",
  "Obor", "Phantom Muspah", "Royal Titans", "Sarachnis", "Scorpia", "Scurrius", "Shellbane Gryphon", "Skotizo",
  "Tempoross", "Thermonuclear Smoke Devil", "Vardorvis", "Venenatis and Spindel", "Vet'ion and Calvar'ion",
  "Vorkath", "The Whisperer", "Wintertodt", "Yama", "Zalcano", "Zulrah", "Chambers of Xeric",
  "The Fractured Archive", "Theatre of Blood", "Tombs of Amascut",
];

describe("favorite icons", () => {
  it.each(BOSS_PAGES)("has a boss icon for a drop from %s", (page) => {
    expect(bossMetrics).toContain(sourceMetric(page));
  });

  it("uses the clue's own tier, and the collection log for anything else", () => {
    expect(sourceMetric("Elite Treasure Trails (Rare)")).toBe("clue_scrolls_elite");
    expect(sourceMetric("Shared Treasure Trail Rewards")).toBe("clue_scrolls_all");
    for (const source of ["Pest Control", "constructor", null, ""]) {
      expect(sourceMetric(source)).toBe("collections_logged");
    }
  });

  it("uses a milestone's own metric", () => {
    expect(favoriteMetric({ kind: "milestone", metric: "sailing", source: "Level milestone" })).toBe("sailing");
    expect(favoriteMetric({ kind: "milestone", metric: "ehb", source: "Milestone" })).toBe("overall");
  });
});

describe("favoriteDate", () => {
  it("shows a day the member typed as that day, wherever the visitor is", () => {
    const typed = { achieved_at: "2026-08-03T00:00:00+00:00", date_by_member: true };
    expect(favoriteDate(typed)).toBe(formatDate(new Date(2026, 7, 3)));
  });

  it("is empty without a date", () => {
    expect(favoriteDate({ achieved_at: null, date_by_member: false })).toBe("");
  });
});

it("lists the newest first, then those without a date by when they were picked", () => {
  const order = newestFirst([
    { wom_id: 1, achieved_at: null, picked_at: "2027-01-01T00:00:00Z" },
    { wom_id: 2, achieved_at: "2026-01-01T00:00:00Z", picked_at: "2027-01-01T00:00:00Z" },
    { wom_id: 3, achieved_at: null, picked_at: "2027-01-05T00:00:00Z" },
    { wom_id: 4, achieved_at: "2026-12-01T00:00:00Z", picked_at: "2026-12-30T00:00:00Z" },
  ]);
  expect(order.map((f) => f.wom_id)).toEqual([4, 2, 3, 1]);
});
