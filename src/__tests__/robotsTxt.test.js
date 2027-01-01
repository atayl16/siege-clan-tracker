import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const ROBOTS = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../public/robots.txt"), "utf8");

const RULES = ROBOTS.split("\n")
  .map((line) => line.replace(/#.*/, "").trim())
  .map((line) => line.match(/^(allow|disallow):\s*(\S+)$/i))
  .filter(Boolean)
  .map(([, type, path]) => ({ allow: type.toLowerCase() === "allow", path }));

/**
 * Google's and Bing's reading: of the rules whose path starts the URL, the
 * longest wins, and Allow wins a tie. No rule matching means allowed.
 */
function crawlable(url) {
  const winner = RULES.filter((rule) => url.startsWith(rule.path)).sort(
    (a, b) => b.path.length - a.path.length || b.allow - a.allow
  )[0];
  return winner ? winner.allow : true;
}

describe("robots.txt", () => {
  it("uses plain path prefixes only, which is all crawlable() understands", () => {
    expect(RULES.length).toBeGreaterThan(0);
    expect(RULES.filter((rule) => /[*$]/.test(rule.path))).toEqual([]);
  });

  // Google runs each page's JavaScript; data it may not fetch leaves the page
  // saying "Couldn't load...", which it reports as a soft 404.
  it.each([
    "/api/wom-group",
    "/api/wom-group-gained?startDate=2026-12-14T19%3A00%3A00.000Z&endDate=2026-12-21T19%3A00%3A00.000Z",
    "/api/wom-group-stats",
    "/api/wom-group-achievements",
    "/api/wom-competitions",
    "/api/wom-competition-leaders",
    "/api/runeprofile-clan-activity",
    "/api/runeprofile-clan-activity?view=hall",
  ])("lets crawlers load the public pages' data: %s", (url) => {
    expect(crawlable(url)).toBe(true);
  });

  it.each(["/", "/members", "/events", "/leaderboard", "/achievements", "/about"])(
    "lets crawlers in to the public page %s",
    (url) => {
      expect(crawlable(url)).toBe(true);
    }
  );

  it.each([
    "/api/users",
    "/api/claim-requests",
    "/api/user-goals",
    "/api/members",
    "/api/events",
    "/api/races",
    "/api/wom-player?id=123",
    "/api/wom-player-timeline?id=123&period=year",
    "/api/runeprofile-activity?username=someone",
    "/api/runeprofile-drops?username=someone",
    "/api/wom-player-achievements?id=123",
    "/.netlify/functions/admin-update-member",
    "/admin",
    "/profile",
    "/races/1/edit",
  ])("keeps crawlers out of %s", (url) => {
    expect(crawlable(url)).toBe(false);
  });
});
