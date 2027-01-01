import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { SWRConfig } from "swr";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

let rows = [];
let loadError = null;
vi.mock("../supabaseClient", () => ({
  supabase: {
    from: () => ({ select: async () => ({ data: loadError ? null : rows, error: loadError }) }),
    auth: { getSession: async () => ({ data: { session: { access_token: "token-1" } } }) },
  },
}));

import FavoriteCard from "../components/Favorite";
import FavoritePin from "../components/FavoritePin";
import ClanFavorites from "../components/ClanFavorites";

const member = { wom_id: 7, name: "Test Main", womrole: "ruby" };
const saved = (over = {}) => ({
  wom_id: 7,
  kind: "drop",
  title: "Twisted bow",
  metric: null,
  source: "Chambers of Xeric",
  achieved_at: "2026-11-22T18:00:00Z",
  date_by_member: false,
  kc: 214,
  picked_at: "2027-01-01T00:00:00Z",
  members: { name: "Test Main", womrole: "ruby", hidden: false, left_date: null },
  ...over,
});
const DROPS = [
  { id: 1, name: "Tanzanite fang", at: "2026-08-03 18:00:00.123456", pages: ["Zulrah"] },
  { id: 2, name: "Draconic visage", at: null, pages: ["Vorkath", "King Black Dragon"] },
];
const MILESTONES = [
  { name: "99 Sailing", metric: "sailing", at: "2026-12-01T12:00:00Z" },
  { name: "500 Zulrah kills", metric: "zulrah", at: null },
];

const show = (ui) =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <MemoryRouter>{ui}</MemoryRouter>
    </SWRConfig>
  );

describe("FavoriteCard", () => {
  const realFetch = globalThis.fetch;
  let replies;
  const posted = () =>
    globalThis.fetch.mock.calls.filter(([url]) => url.includes("user-favorite")).map(([, init]) => JSON.parse(init.body));

  beforeEach(() => {
    rows = [];
    loadError = null;
    replies = {
      "/api/runeprofile-drops": { found: true, drops: DROPS },
      "/api/wom-player-achievements": MILESTONES,
      "user-favorite": { favorite: saved({ title: "Tanzanite fang", source: "Zulrah", kc: 88, members: undefined }) },
    };
    globalThis.fetch = vi.fn(async (url) => {
      const reply = replies[Object.keys(replies).find((part) => url.includes(part))];
      return reply instanceof Response ? reply : new Response(JSON.stringify(reply), { status: 200 });
    });
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const openPicker = async () => userEvent.click(await screen.findByRole("button", { name: "Pick a Favorite" }));

  it("shows the favorite, and says which parts the member added", async () => {
    rows = [saved()];
    show(<FavoriteCard member={member} />);
    expect(await screen.findByText("Twisted bow")).toBeInTheDocument();
    expect(screen.getByText("Chambers of Xeric")).toBeInTheDocument();
    expect(screen.getByText(/^214 KC/)).toHaveTextContent("214 KC (added by the member)");
    expect(screen.getByText(/2026/)).not.toHaveTextContent("added by the member");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("picks a drop, adds the kill count and shows it without a reload", async () => {
    show(<FavoriteCard member={member} />);
    await openPicker();
    await userEvent.click(await screen.findByRole("button", { name: /^Pick Tanzanite fang, Zulrah/ }));
    expect(screen.getByText("Tanzanite fang")).toHaveFocus();
    expect(screen.queryByLabelText(/^When You Got It/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Kill Count/), "88");
    await userEvent.click(screen.getByRole("button", { name: "Save Favorite" }));

    expect(await screen.findByRole("button", { name: "Change favorite" })).toBeInTheDocument();
    expect(screen.getByText(/^88 KC/)).toBeInTheDocument();
    expect(posted()).toEqual([
      { womId: 7, pick: { kind: "drop", itemId: 1, at: DROPS[0].at, source: "Zulrah", kc: 88 } },
    ]);
  });

  it("asks for the date and the place when they are not known", async () => {
    show(<FavoriteCard member={member} />);
    await openPicker();
    await userEvent.click(await screen.findByRole("button", { name: /^Pick Draconic visage, Several places · no date/ }));
    await userEvent.selectOptions(screen.getByLabelText(/^Where You Got It/), "Vorkath");
    await userEvent.type(screen.getByLabelText(/^When You Got It/), "2024-05-17");
    await userEvent.click(screen.getByRole("button", { name: "Save Favorite" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].pick).toEqual({ kind: "drop", itemId: 2, at: null, source: "Vorkath", date: "2024-05-17", kc: null });
  });

  it("finds a drop by its boss", async () => {
    show(<FavoriteCard member={member} />);
    await openPicker();
    await userEvent.type(await screen.findByPlaceholderText("Search drops or bosses..."), "vork");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Draconic visage")).toBeInTheDocument();
  });

  it("loads milestones only when asked, and needs no kill count for one", async () => {
    show(<FavoriteCard member={member} />);
    await openPicker();
    await screen.findByText("Tanzanite fang");
    expect(globalThis.fetch.mock.calls.some(([url]) => url.includes("achievements"))).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Milestones" }));
    await userEvent.click(await screen.findByRole("button", { name: /^Pick 99 Sailing/ }));
    expect(screen.queryByLabelText(/Kill Count/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save Favorite" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].pick).toEqual({ kind: "milestone", name: "99 Sailing", metric: "sailing" });
  });

  it("goes back to the same list and search", async () => {
    show(<FavoriteCard member={member} />);
    await openPicker();
    await userEvent.click(screen.getByRole("button", { name: "Milestones" }));
    await userEvent.type(await screen.findByPlaceholderText("Search milestones..."), "zulrah");
    await userEvent.click(screen.getByRole("button", { name: /^Pick 500 Zulrah kills/ }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByPlaceholderText("Search milestones...")).toHaveValue("zulrah");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("offers nothing for a character the site cannot read", async () => {
    show(
      <>
        <FavoriteCard member={{ name: "Unknown Player" }} />
        <FavoriteCard member={member} />
      </>
    );
    expect(await screen.findAllByRole("button", { name: "Pick a Favorite" })).toHaveLength(1);
  });

  it("opens on the picker, and moves there, when the side card was pressed", async () => {
    rows = [saved()];
    // The side card has loaded the favorites by then, so they are cached.
    const cache = new Map();
    const withCache = (ui) => (
      <SWRConfig value={{ provider: () => cache }}>
        <MemoryRouter>{ui}</MemoryRouter>
      </SWRConfig>
    );
    const { rerender } = render(withCache(<FavoritePin characters={[member]} onPick={() => {}} />));
    await screen.findByText("Twisted bow");
    rerender(withCache(<FavoriteCard member={member} startPicking />));
    expect(screen.getByRole("heading", { name: "Pick Your Favorite" })).toHaveFocus();
    expect(await screen.findByRole("button", { name: /^Pick Tanzanite fang/ })).toBeInTheDocument();
  });

  it("points a character without RuneProfile to milestones", async () => {
    replies["/api/runeprofile-drops"] = { found: false, drops: [] };
    show(<FavoriteCard member={member} />);
    await openPicker();
    expect(await screen.findByText(/Test Main is not on RuneProfile/)).toHaveTextContent("pick a milestone instead");
  });

  it("keeps what was filled in when saving fails, and says why", async () => {
    replies["user-favorite"] = new Response(JSON.stringify({ error: "Could not check that with RuneProfile." }), { status: 502 });
    show(<FavoriteCard member={member} />);
    await openPicker();
    await userEvent.click(await screen.findByRole("button", { name: /^Pick Tanzanite fang/ }));
    await userEvent.type(screen.getByLabelText(/^Kill Count/), "88");
    await userEvent.click(screen.getByRole("button", { name: "Save Favorite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not check that with RuneProfile.");
    expect(screen.getByLabelText(/^Kill Count/)).toHaveValue(88);
  });

  it("removes the favorite", async () => {
    rows = [saved()];
    replies["user-favorite"] = { favorite: null };
    show(<FavoriteCard member={member} />);
    await userEvent.click(await screen.findByRole("button", { name: "Change favorite" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove Favorite" }));
    expect(await screen.findByRole("button", { name: "Pick a Favorite" })).toBeInTheDocument();
    expect(posted()).toEqual([{ womId: 7, remove: true }]);
  });

  it("lets nothing be picked while the old one is being removed", async () => {
    rows = [saved()];
    let finish;
    const removed = new Promise((resolve) => (finish = resolve));
    const answer = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation(async (url) => (url.includes("user-favorite") ? removed : answer(url)));
    show(<FavoriteCard member={member} />);
    await userEvent.click(await screen.findByRole("button", { name: "Change favorite" }));
    const pick = await screen.findByRole("button", { name: /^Pick Tanzanite fang/ });
    await userEvent.click(screen.getByRole("button", { name: "Remove Favorite" }));
    expect(pick).toBeDisabled();
    finish(new Response(JSON.stringify({ favorite: null }), { status: 200 }));
    expect(await screen.findByRole("button", { name: "Pick a Favorite" })).toBeInTheDocument();
  });

  it("keeps a hidden character out of the Favorites tab after a save", async () => {
    show(
      <>
        <FavoriteCard member={{ ...member, hidden: true }} />
        <ClanFavorites />
      </>
    );
    await openPicker();
    await userEvent.click(await screen.findByRole("button", { name: /^Pick Tanzanite fang/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save Favorite" }));
    expect(await screen.findByRole("button", { name: "Change favorite" })).toBeInTheDocument();
    expect(screen.getByText("No favorites yet.")).toBeInTheDocument();
  });

  it("does not claim there is none when it could not load", async () => {
    loadError = { message: "relation does not exist" };
    show(<FavoriteCard member={member} />);
    expect(await screen.findByText(/Could not load Test Main's favorite/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pick a Favorite" })).not.toBeInTheDocument();
  });
});

describe("FavoritePin, the profile's side card", () => {
  const main = { wom_id: 7, name: "Test Main" };
  const alts = [{ wom_id: 8, name: "Test Alt" }, { wom_id: 9, name: "Test Other" }];
  const ofAlt = (wom_id, title, picked_at) => saved({ wom_id, title, picked_at });
  const onPick = vi.fn();
  beforeEach(() => {
    rows = [];
    loadError = null;
    onPick.mockClear();
  });

  it("shows the main's favorite, even when an alt's is newer", async () => {
    rows = [ofAlt(8, "Alt drop", "2027-02-01T00:00:00Z"), saved()];
    show(<FavoritePin characters={[main, ...alts]} onPick={onPick} />);
    expect(await screen.findByText("Twisted bow")).toBeInTheDocument();
    expect(screen.getByText(/^214 KC/)).toHaveTextContent("214 KC (added by you)");
    expect(screen.queryByText("Alt drop")).not.toBeInTheDocument();
    expect(screen.queryByText("Test Main")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change favorite" }));
    expect(onPick).toHaveBeenCalledWith(7);
  });

  it("shows the latest pick of the others, with its name, when the main has none", async () => {
    rows = [ofAlt(8, "Older pick", "2027-01-01T00:00:00Z"), ofAlt(9, "Newer pick", "2027-01-02T00:00:00Z"), ofAlt(99, "Not theirs", "2027-02-01T00:00:00Z")];
    show(<FavoritePin characters={[main, ...alts]} onPick={onPick} />);
    expect(await screen.findByText("Newer pick")).toBeInTheDocument();
    expect(screen.getByText("Test Other")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change favorite" }));
    expect(onPick).toHaveBeenCalledWith(9);
  });

  it("invites a pick for the main when there are none", async () => {
    show(<FavoritePin characters={[main, ...alts]} onPick={onPick} />);
    await userEvent.click(await screen.findByRole("button", { name: "Pick the drop or milestone" }));
    expect(onPick).toHaveBeenCalledWith(7);
  });

  it("is left out for a character the site cannot read, and when favorites could not load", async () => {
    const { container, unmount } = show(<FavoritePin characters={[{ name: "Unknown Player" }]} onPick={onPick} />);
    await waitFor(() => expect(container.querySelector("section")).toBeNull());
    unmount();
    loadError = { message: "relation does not exist" };
    show(
      <>
        <FavoritePin characters={[main]} onPick={onPick} />
        <FavoriteCard member={main} />
      </>
    );
    await screen.findByText(/Could not load Test Main's favorite/);
    expect(screen.queryByText("Your Favorite")).not.toBeInTheDocument();
  });
});

describe("the Favorites tab", () => {
  const other = (womId, name, over = {}, memberOver = {}) =>
    saved({ wom_id: womId, members: { name, womrole: "prefect", hidden: false, left_date: null, ...memberOver }, ...over });

  beforeEach(() => {
    loadError = null;
    rows = [
      saved(),
      other(8, "Test Newer", { title: "99 Sailing", kind: "milestone", metric: "sailing", source: "Level milestone", kc: null, achieved_at: "2026-12-12T00:00:00Z" }),
      other(9, "Test Hidden", {}, { hidden: true }),
      other(10, "Test Left", {}, { left_date: "2026-12-30" }),
      saved({ wom_id: 11, members: null }),
    ];
  });

  it("shows current members' favorites, newest first, and credits the kill counts once", async () => {
    show(<ClanFavorites />);
    await screen.findByText("Test Main");
    const cards = screen.getAllByRole("listitem");
    expect(cards.map((c) => c.querySelector(".fav-who").textContent)).toEqual(["Test Newer", "Test Main"]);
    expect(within(cards[1]).getByText(/214 KC$/)).toBeInTheDocument();
    expect(screen.getByText(/Members add kill counts/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pick your favorite" })).toHaveAttribute("href", "/profile?tab=achievements");
  });

  it("searches by player, favorite or where it came from", async () => {
    show(<ClanFavorites />);
    await screen.findByText("Test Main");
    const search = screen.getByPlaceholderText("Search favorites or players...");
    for (const [text, name] of [["newer", "Test Newer"], ["twisted", "Test Main"], ["xeric", "Test Main"]]) {
      await userEvent.clear(search);
      await userEvent.type(search, text);
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    await userEvent.type(search, "zzz");
    expect(screen.getByText("Nothing found.")).toBeInTheDocument();
  });

  it("says when there are none, and when they could not load", async () => {
    rows = [];
    const { unmount } = show(<ClanFavorites />);
    expect(await screen.findByText("No favorites yet.")).toBeInTheDocument();
    unmount();
    loadError = { message: "relation does not exist" };
    show(<ClanFavorites />);
    expect(await screen.findByText(/Could not load favorites/)).toBeInTheDocument();
  });
});
