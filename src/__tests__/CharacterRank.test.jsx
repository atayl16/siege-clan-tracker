import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import CharacterRank from "../components/CharacterRank";

const ruby = {
  wom_id: 7,
  name: "Test Main",
  womrole: "ruby",
  first_xp: 40000000,
  current_xp: 65000000,
  current_lvl: 1950,
  ehb: 312.4,
};

const show = (member, props = {}) =>
  render(<CharacterRank member={member} requests={[]} requestSwitch={vi.fn()} {...props} />);

describe("CharacterRank", () => {
  it("shows the rank, the next one and how far off it is", () => {
    show(ruby);
    expect(screen.getByText("Ruby")).toBeInTheDocument();
    expect(screen.getByText("Diamond")).toBeInTheDocument();
    expect(screen.getByText("25,000,000 of 40,000,000 clan XP")).toBeInTheDocument();
    expect(screen.getByText("15,000,000 to go")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "63");
  });

  it("shows the rank on the other path", () => {
    show(ruby);
    expect(screen.getByText("On the Combat Path")).toBeInTheDocument();
    expect(screen.getByText("Leader")).toBeInTheDocument();
    // 187.6 left rounds up, so nobody reads "0 to go" early.
    expect(screen.getByText("312 EHB, 188 to Supervisor")).toBeInTheDocument();
  });

  it("says when a rank is earned but not given yet", () => {
    show({ ...ruby, current_xp: 85000000 });
    expect(screen.getByText(/You've earned/)).toHaveTextContent("You've earned Diamond.");
  });

  it("asks a newly maxed member to tell staff, who get no alert for it", () => {
    show({ ...ruby, current_lvl: 2376 });
    expect(screen.getByText(/You've earned/)).toHaveTextContent("You've earned Maxed. Let a staff member know on Discord");
  });

  it("has no bar at the top of a path", () => {
    show({ ...ruby, womrole: "tzkal", ehb: 1600 });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("That's the top rank on this path.")).toBeInTheDocument();
  });

  it("shows both paths for a staff role, with nothing to request", () => {
    show({ ...ruby, womrole: "deputy_owner" });
    expect(screen.getByText("Deputy Owner")).toBeInTheDocument();
    expect(screen.getByText("On the Skiller Path")).toBeInTheDocument();
    expect(screen.getByText("On the Combat Path")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows nothing for a character whose role is not known", () => {
    const { container } = show({ name: "Unknown Player" });
    expect(container).toBeEmptyDOMElement();
  });

  it("sends the request with the note", async () => {
    const requestSwitch = vi.fn().mockResolvedValue();
    show(ruby, { requestSwitch });
    fireEvent.click(screen.getByRole("button", { name: "Request a Switch" }));
    fireEvent.change(screen.getByLabelText("Note to Staff (Optional)"), { target: { value: " mostly bossing " } });
    fireEvent.click(screen.getByRole("button", { name: "Send Request" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Send Request" })).toBeNull());
    expect(requestSwitch).toHaveBeenCalledWith({ womId: 7, toPath: "fighter", note: "mostly bossing" });
  });

  it("keeps the form and the note when sending fails", async () => {
    show(ruby, { requestSwitch: vi.fn().mockRejectedValue(new Error("Try again in a few minutes.")) });
    fireEvent.click(screen.getByRole("button", { name: "Request a Switch" }));
    fireEvent.change(screen.getByLabelText("Note to Staff (Optional)"), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send Request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in a few minutes.");
    expect(screen.getByLabelText("Note to Staff (Optional)")).toHaveValue("hello");
  });

  it("says a request is waiting instead of offering another", () => {
    const requests = [{ wom_id: 7, to_path: "fighter", requested_at: new Date(Date.now() - 86400000).toISOString() }];
    show(ruby, { requests });
    expect(screen.getByRole("status")).toHaveTextContent(/You asked to switch on/);
    expect(screen.queryByRole("button", { name: "Request a Switch" })).toBeNull();
  });

  it("offers it again after a week, or once the switch has been made", () => {
    const asked = (daysAgo) => [
      { wom_id: 7, to_path: "fighter", requested_at: new Date(Date.now() - daysAgo * 86400000).toISOString() },
    ];
    const { unmount } = show(ruby, { requests: asked(8) });
    expect(screen.getByRole("button", { name: "Request a Switch" })).toBeInTheDocument();
    unmount();
    show({ ...ruby, womrole: "leader" }, { requests: asked(1) });
    expect(screen.getByText("On the Skiller Path")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request a Switch" })).toBeInTheDocument();
  });
});
