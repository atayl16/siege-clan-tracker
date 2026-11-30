import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const getSession = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { auth: { getSession: () => getSession() } } }));

import { fetchMemberBaseline, isFromEarlierMembership } from "../utils/memberBaselines";

describe("isFromEarlierMembership", () => {
  const saved = { join_date: "2025-04-16T00:00:00+00:00" };

  it("is true when the saved join date is an earlier day than the current one", () => {
    expect(isFromEarlierMembership(saved, "2026-11-30T15:09:17.366+00:00")).toBe(true);
  });

  it("is false on the same day, a later day, or with a date missing", () => {
    expect(isFromEarlierMembership(saved, "2025-04-16T00:00:00+00:00")).toBe(false);
    expect(isFromEarlierMembership(saved, "2025-04-16T18:30:00+00:00")).toBe(false);
    expect(isFromEarlierMembership(saved, "2024-01-01")).toBe(false);
    expect(isFromEarlierMembership(null, "2026-11-30")).toBe(false);
    expect(isFromEarlierMembership({ join_date: null }, "2026-11-30")).toBe(false);
    expect(isFromEarlierMembership(saved, null)).toBe(false);
  });
});

describe("fetchMemberBaseline", () => {
  beforeEach(() => {
    getSession.mockReset().mockResolvedValue({ data: { session: { access_token: "token" } } });
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks the admin function for that WOM ID with the session token", async () => {
    fetch.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { wom_id: 1234 } }) });
    await expect(fetchMemberBaseline(1234)).resolves.toEqual({ wom_id: 1234 });
    expect(fetch).toHaveBeenCalledWith("/.netlify/functions/admin-member-baseline?womId=1234", {
      headers: { Authorization: "Bearer token" },
    });
  });

  it("is null when nothing is saved or nobody is signed in", async () => {
    fetch.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: null }) });
    await expect(fetchMemberBaseline(1234)).resolves.toBeNull();

    getSession.mockResolvedValue({ data: { session: null } });
    await expect(fetchMemberBaseline(1234)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("throws the function's error", async () => {
    fetch.mockResolvedValue({ ok: false, json: async () => ({ error: "Failed to load old stats" }) });
    await expect(fetchMemberBaseline(1234)).rejects.toThrow("Failed to load old stats");
  });
});
