import { supabase } from "../supabaseClient";
import { calendarDay } from "./dates";

/**
 * A former member's saved join date, starting XP and starting level
 * (member_baselines, saved when the sync deleted them), or null when none is
 * saved. Admin only, through the admin-member-baseline function.
 *
 * @param {number|string} womId
 * @returns {Promise<{ join_date: string|null, first_xp: number|null, first_lvl: number|null,
 *   left_date: string|null, saved_at: string }|null>}
 */
export async function fetchMemberBaseline(womId) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) return null;

  const res = await fetch(`/.netlify/functions/admin-member-baseline?womId=${encodeURIComponent(womId)}`, {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not load old stats.");
  return body.data ?? null;
}

/**
 * Whether saved stats are from an earlier membership than the current one,
 * so worth offering: they joined on an earlier day back then. False once
 * they have been put back, and for anyone still on their first membership.
 *
 * @param {object|null} baseline - from fetchMemberBaseline
 * @param {string|Date|null} joinDate - the member's join date now
 */
export function isFromEarlierMembership(baseline, joinDate) {
  const saved = calendarDay(baseline?.join_date);
  const current = calendarDay(joinDate);
  return Boolean(saved && current && saved < current);
}
