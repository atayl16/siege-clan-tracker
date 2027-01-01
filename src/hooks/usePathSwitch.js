import { useState, useEffect, useCallback } from "react";
import { supabase } from "../supabaseClient";
import { postAsMember } from "../utils/postAsMember";

// How long before the same switch can be asked for again. Also WAIT_DAYS in
// netlify/functions/utils/pathSwitch.cjs, which enforces it.
export const SWITCH_WAIT_DAYS = 7;
const WAIT_MS = SWITCH_WAIT_DAYS * 24 * 60 * 60 * 1000;

/**
 * The request still waiting for a character to move to a path, or null.
 *
 * Nobody marks a request as done. Once staff change the rank in game the
 * character is on the path it asked for, so the path it could switch to is
 * the other one and this finds nothing.
 *
 * @returns {{ requestedAt: Date, askAgainAt: Date } | null}
 */
export function waitingSwitch(requests, womId, toPath, now = Date.now()) {
  const request = (requests || []).find((r) => Number(r.wom_id) === Number(womId) && r.to_path === toPath);
  const asked = request ? new Date(request.requested_at).getTime() : NaN;
  if (!(now - asked < WAIT_MS)) return null;
  return { requestedAt: new Date(asked), askAgainAt: new Date(asked + WAIT_MS) };
}

/**
 * The member's requests to switch a character's rank path, and a way to send
 * one. A request is a post in the staff Discord channel, made by the
 * user-path-switch-request function.
 *
 * @param {string|null} userId - null loads nothing
 */
export function usePathSwitch(userId) {
  const [requests, setRequests] = useState([]);

  useEffect(() => {
    if (!userId) return undefined;
    let current = true;
    (async () => {
      try {
        const { data, error } = await supabase
          .from("path_switch_requests")
          .select("wom_id, to_path, requested_at")
          .eq("user_id", userId)
          .not("posted_at", "is", null); // one without it never reached Discord
        if (error) throw error;
        // Keep any request sent while this was loading: it is newer.
        if (current) {
          setRequests((sent) => [
            ...sent,
            ...(data ?? []).filter((r) => !sent.some((s) => Number(s.wom_id) === Number(r.wom_id))),
          ]);
        }
      } catch (err) {
        // The form still works, and the server refuses a repeat.
        console.warn("Could not load path switch requests:", err?.message || err);
      }
    })();
    return () => {
      current = false;
    };
  }, [userId]);

  /** Ask staff for a switch. Throws an Error whose message can be shown. */
  const requestSwitch = useCallback(async ({ womId, toPath, note }) => {
    const request = await postAsMember(
      "user-path-switch-request",
      { womId, toPath, note },
      "request",
      "Could not send your request"
    );
    setRequests((all) => [...all.filter((r) => Number(r.wom_id) !== Number(womId)), request]);
  }, []);

  return { requests, requestSwitch };
}
