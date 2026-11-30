import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const updateMember = vi.fn();
const refreshMembers = vi.fn();
vi.mock("../hooks/useMembers", () => ({
  useMembers: () => ({ updateMember, refreshMembers }),
}));

const fetchMemberBaseline = vi.fn();
vi.mock("../utils/memberBaselines", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchMemberBaseline: (...args) => fetchMemberBaseline(...args),
}));

import MemberEditor from "../components/MemberEditor";

beforeEach(() => {
  fetchMemberBaseline.mockReset().mockResolvedValue(null);
});

const member = (overrides = {}) => ({
  wom_id: 1234,
  name: "Moonfern",
  womrole: "opal",
  join_date: "2024-01-01",
  alt: true,
  ...overrides,
});

describe("MemberEditor alt flag", () => {
  beforeEach(() => {
    updateMember.mockReset().mockResolvedValue({});
    refreshMembers.mockReset().mockResolvedValue();
  });

  it("reflects the member's current alt flag", () => {
    render(<MemberEditor member={member()} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText(/Alt account/)).toBeChecked();
  });

  it("treats a missing flag as not an alt", () => {
    render(
      <MemberEditor member={member({ alt: null })} onSave={vi.fn()} onCancel={vi.fn()} />
    );
    expect(screen.getByLabelText(/Alt account/)).not.toBeChecked();
  });

  it("saves alt: false when an alt is unticked", async () => {
    const onSave = vi.fn();
    render(<MemberEditor member={member()} onSave={onSave} onCancel={vi.fn()} />);

    fireEvent.click(screen.getByLabelText(/Alt account/));
    fireEvent.click(screen.getByRole("button", { name: /Update Member/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(updateMember).toHaveBeenCalledWith(
      expect.objectContaining({ wom_id: "1234", alt: false })
    );
  });
});

describe("MemberEditor Siege Score", () => {
  beforeEach(() => {
    updateMember.mockReset().mockResolvedValue({});
    refreshMembers.mockReset().mockResolvedValue();
  });

  it("leaves the score out when it was not changed, so an award since the page loaded survives", async () => {
    const onSave = vi.fn();
    render(<MemberEditor member={member({ siege_score: 150 })} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/Alt account/));
    fireEvent.click(screen.getByRole("button", { name: /Update Member/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(updateMember.mock.calls[0][0]).not.toHaveProperty("siege_score");
    expect(onSave.mock.calls[0][0]).not.toHaveProperty("siege_score");
  });

  it("sends the score when it was changed here", async () => {
    const onSave = vi.fn();
    render(<MemberEditor member={member({ siege_score: 150 })} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Siege Score/), { target: { name: "siege_score", value: "170" } });
    fireEvent.click(screen.getByRole("button", { name: /Update Member/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(updateMember).toHaveBeenCalledWith(expect.objectContaining({ siege_score: 170 }));
  });
});

describe("MemberEditor Old Stats", () => {
  const returning = () =>
    member({
      join_date: "2026-11-30T15:09:17.366+00:00",
      first_xp: 296000000,
      first_lvl: 2189,
    });
  const saved = (overrides = {}) => ({
    wom_id: 1234,
    join_date: "2025-04-16T00:00:00+00:00",
    first_xp: 213000000,
    first_lvl: 2061,
    left_date: "2026-11-10T09:00:00+00:00",
    saved_at: "2026-11-18T09:00:00+00:00",
    ...overrides,
  });

  beforeEach(() => {
    updateMember.mockReset().mockResolvedValue({});
    refreshMembers.mockReset().mockResolvedValue();
  });

  it("offers a returning member's saved stats, and fills them in only when asked", async () => {
    fetchMemberBaseline.mockResolvedValue(saved());
    render(<MemberEditor member={returning()} onSave={vi.fn()} onCancel={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "Old Stats" })).toBeInTheDocument();
    expect(fetchMemberBaseline).toHaveBeenCalledWith(1234);
    expect(screen.getByText(/Initial XP 213,000,000/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Initial XP/)).toHaveValue(296000000);

    fireEvent.click(screen.getByRole("button", { name: /Use Old Stats/ }));

    expect(screen.getByLabelText(/Initial XP/)).toHaveValue(213000000);
    expect(screen.getByLabelText(/Initial Level/)).toHaveValue(2061);
    expect(screen.getByLabelText(/Join Date/)).toHaveValue("2025-04-16");
    expect(screen.getByText(/Click Update Member to save them/)).toBeInTheDocument();
    expect(updateMember).not.toHaveBeenCalled();
  });

  it("saves the old join date as the same midnight-UTC day it was stored as", async () => {
    fetchMemberBaseline.mockResolvedValue(saved());
    const onSave = vi.fn();
    render(<MemberEditor member={returning()} onSave={onSave} onCancel={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: /Use Old Stats/ }));
    fireEvent.click(screen.getByRole("button", { name: /Update Member/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(updateMember).toHaveBeenCalledWith(
      expect.objectContaining({
        join_date: "2025-04-16T00:00:00.000Z",
        first_xp: 213000000,
        first_lvl: 2061,
      })
    );
  });

  it("says where backup stats came from when no leaving date is known", async () => {
    fetchMemberBaseline.mockResolvedValue(saved({ left_date: null, saved_at: "2026-10-26T12:00:00+00:00" }));
    render(<MemberEditor member={returning()} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText(/From the backup of/)).toBeInTheDocument();
  });

  it("offers nothing for stats from their current membership, such as after a restore", async () => {
    fetchMemberBaseline.mockResolvedValue(saved());
    render(
      <MemberEditor member={member({ join_date: "2025-04-16T00:00:00+00:00" })} onSave={vi.fn()} onCancel={vi.fn()} />
    );
    await waitFor(() => expect(fetchMemberBaseline).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Old Stats" })).not.toBeInTheDocument();
  });

  it("works as before when the old stats cannot be loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMemberBaseline.mockRejectedValue(new Error("Failed to load old stats"));
    const onSave = vi.fn();
    render(<MemberEditor member={returning()} onSave={onSave} onCancel={vi.fn()} />);

    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Old Stats" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Update Member/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    warn.mockRestore();
  });

  it("does not look anything up when adding a new member", () => {
    render(<MemberEditor member={null} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(fetchMemberBaseline).not.toHaveBeenCalled();
  });
});

describe("MemberEditor join date", () => {
  beforeEach(() => {
    updateMember.mockReset().mockResolvedValue({});
    refreshMembers.mockReset().mockResolvedValue();
  });

  // Midnight UTC is how a date field stores a day; the sync stores the
  // moment WOM saw them join. West of the UK, midnight UTC is still the day
  // before on the local clock (run with TZ=America/Los_Angeles to see it).
  it.each([
    ["2025-04-16T00:00:00+00:00", "2025-04-16"],
    ["2026-11-30T15:09:17.366+00:00", "2026-11-30"],
  ])("shows %s as %s and sends it back exactly as stored when unchanged", async (stored, shown) => {
    const onSave = vi.fn();
    render(<MemberEditor member={member({ join_date: stored })} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.getByLabelText(/Join Date/)).toHaveValue(shown);

    fireEvent.click(screen.getByRole("button", { name: /Update Member/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(updateMember).toHaveBeenCalledWith(expect.objectContaining({ join_date: stored }));
  });
});
