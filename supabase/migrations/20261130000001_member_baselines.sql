-- Migration: keep a former member's starting stats
--
-- Since 20261125000001 a former member is deleted 7 days after they leave
-- the WOM group. If they come back, the sync adds them as a new member, with
-- today as their join date and today's XP and level as their starting point.
-- Staff sometimes want to give a returning member their old stats back.
--
--   member_baselines   one row per former member: the join date, starting
--                      XP and starting level they had when they last left.
--                      Saved by remove_departed_member() just before the
--                      delete. Service role only (RLS on, no policies); the
--                      admin member editor reads it through the
--                      admin-member-baseline Netlify function.
--
-- Nothing is restored automatically: by the owner's decision, leaving and
-- coming back must not carry old progress over unless staff choose to. The
-- member editor offers "Use Old Stats", which fills in the form, and the
-- admin saves it like any other edit.
--
-- A few KB: written only when a former member is deleted.
--
-- MUST BE APPLIED TO PRODUCTION BY HAND. Merging does not run migrations.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.member_baselines (
  wom_id     BIGINT      PRIMARY KEY,
  join_date  TIMESTAMPTZ,
  first_xp   BIGINT,
  first_lvl  INTEGER,
  left_date  TIMESTAMPTZ,
  saved_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.member_baselines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_baselines FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_baselines TO service_role;

-- As in 20261125000001, plus the INSERT that saves the member's starting
-- stats before they go. A member who leaves again replaces their earlier
-- row: it holds what they had when they last left.
CREATE OR REPLACE FUNCTION remove_departed_member(p_wom_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- Lock the row so a rejoin being processed at the same moment either
  -- finishes first (and this finds nothing to delete) or waits for this.
  PERFORM 1
  FROM members
  WHERE wom_id = p_wom_id
    AND left_date IS NOT NULL
    AND left_date <= NOW() - INTERVAL '7 days'
    AND active IS NOT TRUE
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  INSERT INTO member_baselines (wom_id, join_date, first_xp, first_lvl, left_date, saved_at)
  SELECT wom_id, join_date, first_xp, first_lvl, left_date, NOW()
  FROM members
  WHERE wom_id = p_wom_id
  ON CONFLICT (wom_id) DO UPDATE SET
    join_date = EXCLUDED.join_date,
    first_xp = EXCLUDED.first_xp,
    first_lvl = EXCLUDED.first_lvl,
    left_date = EXCLUDED.left_date,
    saved_at = EXCLUDED.saved_at;

  -- These go before the member: player_claims and claim_codes have foreign
  -- keys to members (claim_requests and user_goals too, in the local schema),
  -- and without one they would be left pointing at nobody.
  DELETE FROM player_claims WHERE wom_id = p_wom_id;
  DELETE FROM claim_codes WHERE wom_id = p_wom_id;
  DELETE FROM claim_requests WHERE wom_id = p_wom_id;
  DELETE FROM user_goals WHERE wom_id = p_wom_id;
  DELETE FROM members WHERE wom_id = p_wom_id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION remove_departed_member(BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION remove_departed_member(BIGINT) TO service_role;
