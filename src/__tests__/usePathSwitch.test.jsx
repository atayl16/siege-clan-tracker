import { renderHook, act, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

const from = vi.fn();
const not = vi.fn();
let result = { data: [], error: null };
let session = { access_token: "tok" };
vi.mock("../supabaseClient", () => {
  const builder = {
    select: () => builder,
    eq: () => builder,
    not: (...args) => {
      not(...args);
      return Promise.resolve(result);
    },
  };
  return {
    supabase: {
      from: (table) => {
        from(table);
        return builder;
      },
      auth: { getSession: async () => ({ data: { session } }) },
    },
  };
});

import { usePathSwitch } from "../hooks/usePathSwitch";

const asked = { wom_id: 7, to_path: "fighter", requested_at: "2027-01-01T12:00:00Z" };

describe("usePathSwitch", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    from.mockClear();
    result = { data: [], error: null };
    session = { access_token: "tok" };
    globalThis.fetch = vi.fn();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("loads the member's requests, and nothing when there is no one to load for", async () => {
    result = { data: [asked], error: null };
    const { result: hook } = renderHook(() => usePathSwitch("u1"));
    await waitFor(() => expect(hook.current.requests).toEqual([asked]));
    // Only requests that reached Discord.
    expect(not).toHaveBeenCalledWith("posted_at", "is", null);
    from.mockClear();
    renderHook(() => usePathSwitch(null));
    expect(from).not.toHaveBeenCalled();
  });

  it("carries on with none when they cannot be loaded", async () => {
    result = { data: null, error: { message: "relation does not exist" } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { result: hook } = renderHook(() => usePathSwitch("u1"));
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(hook.current.requests).toEqual([]);
    warn.mockRestore();
  });

  it("sends a request as the signed-in member and remembers it", async () => {
    globalThis.fetch.mockResolvedValue(new Response(JSON.stringify({ request: asked }), { status: 200 }));
    const { result: hook } = renderHook(() => usePathSwitch("u1"));
    await act(() => hook.current.requestSwitch({ womId: 7, toPath: "fighter", note: "hi" }));
    const [url, init] = globalThis.fetch.mock.calls[0];
    expect(url).toBe("/.netlify/functions/user-path-switch-request");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual({ womId: 7, toPath: "fighter", note: "hi" });
    expect(hook.current.requests).toEqual([asked]);
  });

  it("keeps a request sent while the earlier ones were still loading", async () => {
    let finishLoading;
    result = new Promise((resolve) => (finishLoading = resolve));
    globalThis.fetch.mockResolvedValue(new Response(JSON.stringify({ request: asked }), { status: 200 }));
    const { result: hook } = renderHook(() => usePathSwitch("u1"));
    await act(() => hook.current.requestSwitch({ womId: 7, toPath: "fighter", note: "" }));
    const older = { wom_id: 8, to_path: "skiller", requested_at: "2026-12-30T12:00:00Z" };
    await act(async () => finishLoading({ data: [older], error: null }));
    expect(hook.current.requests).toEqual([asked, older]);
  });

  it("passes on the server's reason, and has one of its own for anything else", async () => {
    const { result: hook } = renderHook(() => usePathSwitch("u1"));
    const send = () => hook.current.requestSwitch({ womId: 7, toPath: "fighter", note: "" });
    globalThis.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Already asked." }), { status: 409 }));
    await expect(send()).rejects.toThrow("Already asked.");
    globalThis.fetch.mockResolvedValueOnce(new Response("<html>", { status: 502 }));
    await expect(send()).rejects.toThrow("Could not send your request. Try again later.");
    globalThis.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(send()).rejects.toThrow("Check your connection");
    session = null;
    await expect(send()).rejects.toThrow("Sign in again");
  });
});
