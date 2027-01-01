import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";

const MEMBERS = [
  { wom_id: 7, name: "Test Main", womrole: "ruby", current_xp: 2, first_xp: 1 },
  { wom_id: 8, name: "Test Other", womrole: "deputy_owner", current_xp: 3, first_xp: 1 },
];
const FAVORITE = { wom_id: 7, kind: "drop", title: "Twisted bow", source: "Chambers of Xeric", achieved_at: null, date_by_member: false, kc: null };

vi.mock("../hooks/useMembers", () => ({ useMembers: () => ({ members: MEMBERS, loading: false }) }));
vi.mock("../hooks/useGroup", () => ({ useGroup: () => ({ groupData: null, loading: false }) }));
vi.mock("../hooks/useWeeklyTitles", () => ({ useTitleHolders: () => ({ byMember: new Map() }) }));
const useFavorites = vi.fn(() => ({ favoriteOf: (womId) => (womId === 7 ? FAVORITE : null) }));
vi.mock("../hooks/useFavorites", () => ({ useFavorites: (...args) => useFavorites(...args) }));

import MemberTable from "../components/MemberTable";

describe("a member's favorite on the Members page", () => {
  it("shows in their opened row, and loads only once a row is opened", async () => {
    render(<MemberTable />);
    expect(useFavorites).toHaveBeenLastCalledWith(false);
    await userEvent.click(screen.getByText("Test Main"));
    expect(useFavorites).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("heading", { name: "Favorite" })).toBeInTheDocument();
    expect(screen.getByText("Twisted bow")).toBeInTheDocument();

    await userEvent.click(screen.getByText("Test Other"));
    expect(screen.queryByRole("heading", { name: "Favorite" })).not.toBeInTheDocument();
  });

  it("keeps each member's rank icon", () => {
    render(<MemberTable />);
    expect(screen.getByLabelText("Ruby gem")).toBeInTheDocument();
    expect(screen.getByLabelText("Deputy Owner icon")).toBeInTheDocument();
    expect(screen.queryByLabelText("Owner icon")).not.toBeInTheDocument();
  });
});
