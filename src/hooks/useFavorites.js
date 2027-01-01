import { useCallback } from "react";
import useSWR from "swr";
import { supabase } from "../supabaseClient";
import { fetchJson } from "../utils/fetchJson";
import { postAsMember } from "../utils/postAsMember";

const FAILED = "Could not save your favorite";

async function fetchFavorites() {
  const { data, error } = await supabase
    .from("member_favorites")
    .select(
      "wom_id, kind, title, metric, source, achieved_at, date_by_member, kc, picked_at, members(name, womrole, hidden, left_date)"
    );
  if (error) throw error;
  return data ?? [];
}

/**
 * Every member's favorite drop or milestone (at most one per character), and
 * ways to change your own. One small query for the whole clan, shared by the
 * profile, the Members page and the Favorites tab.
 *
 * @param {boolean} [load] - false fetches nothing yet
 */
export function useFavorites(load = true) {
  const { data, error, mutate } = useSWR(load ? "member_favorites" : null, fetchFavorites, {
    revalidateOnFocus: false,
    dedupingInterval: 5 * 60 * 1000,
  });

  const favoriteOf = (womId) => data?.find((f) => Number(f.wom_id) === Number(womId)) ?? null;

  /**
   * Save a favorite for one of the member's characters. Throws an Error whose
   * message can be shown.
   * @param {{ wom_id: number, name: string, womrole: string, hidden?: boolean }} member
   * @param {object} pick - see saveFavorite in netlify/functions/utils/favorites.cjs
   */
  const saveFavorite = useCallback(
    async (member, pick) => {
      const favorite = await postAsMember("user-favorite", { womId: member.wom_id, pick }, "favorite", FAILED);
      const { name, womrole, hidden = false } = member;
      const saved = { ...favorite, members: { name, womrole, hidden, left_date: null } };
      await mutate((all = []) => [...all.filter((f) => Number(f.wom_id) !== Number(saved.wom_id)), saved], {
        revalidate: false,
      });
    },
    [mutate]
  );

  /** Remove a character's favorite. Throws like saveFavorite. */
  const removeFavorite = useCallback(
    async (womId) => {
      await postAsMember("user-favorite", { womId, remove: true }, "favorite", "Could not remove your favorite");
      await mutate((all = []) => all.filter((f) => Number(f.wom_id) !== Number(womId)), { revalidate: false });
    },
    [mutate]
  );

  return { favorites: data ?? [], favoriteOf, loading: load && !data && !error, error, saveFavorite, removeFavorite };
}

// Edge-cached for 10 minutes, like the other RuneProfile and Wise Old Man data.
const ONCE = { refreshInterval: 0, revalidateOnFocus: false, dedupingInterval: 10 * 60 * 1000 };

/**
 * The drops a character can have as a favorite. null fetches nothing.
 * found is false for a character without RuneProfile.
 */
export function useCharacterDrops(username) {
  const key = username ? `/api/runeprofile-drops?username=${encodeURIComponent(username)}` : null;
  const { data, error } = useSWR(key, fetchJson, ONCE);
  return { drops: data?.drops ?? [], found: data?.found !== false, loading: Boolean(key) && !data && !error, error };
}

/** The Wise Old Man milestones a character can have as a favorite. null fetches nothing. */
export function useCharacterMilestones(womId) {
  const key = womId ? `/api/wom-player-achievements?id=${womId}` : null;
  const { data, error } = useSWR(key, fetchJson, ONCE);
  return { milestones: data ?? [], loading: Boolean(key) && !data && !error, error };
}
