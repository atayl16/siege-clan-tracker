-- Migration: one owner per character
--
-- player_claims was only unique on (user_id, wom_id), so the database let two
-- different people own the same character. Everything that writes a claim
-- checks for an owner first, but nothing held the two steps together: if two
-- claims landed at the same moment, both passed the check and both were
-- saved. The writers are redeem_claim_code(), approving a claim request
-- (admin-process-claim-request.cjs) and the hourly sync, which moves a claim
-- when it joins two records of one player (sync-wom.cjs).
--
--   player_claims_one_owner   unique index on wom_id. The second claim is now
--                             refused, whoever writes it.
--   redeem_claim_code()       as in 20260907000004, plus the usual "already
--                             been claimed" answer when the index refuses.
--
-- NOT covered: claims made the old way, in members.claimed_by. The index does
-- not see them.
--
-- If any character already has two owners, this stops with their IDs and
-- changes nothing. It never deletes a claim. To look first (read only):
--
--   SELECT wom_id, COUNT(*) AS owners
--   FROM player_claims GROUP BY wom_id HAVING COUNT(*) > 1;
--
-- MUST BE APPLIED TO PRODUCTION BY HAND, after the PR is merged and deployed.
-- Merging does not run migrations. Safe to run more than once.

BEGIN;

DO $$
DECLARE
  v_shared TEXT;
BEGIN
  SELECT string_agg(wom_id::text, ', ' ORDER BY wom_id) INTO v_shared
  FROM (
    SELECT wom_id FROM player_claims
    WHERE wom_id IS NOT NULL
    GROUP BY wom_id HAVING COUNT(*) > 1
  ) AS shared;

  IF v_shared IS NOT NULL THEN
    RAISE EXCEPTION 'Nothing was changed. These characters have more than one owner in player_claims: %. Remove the wrong claims, then run this again.', v_shared;
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS player_claims_one_owner ON player_claims (wom_id);

CREATE OR REPLACE FUNCTION redeem_claim_code(p_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    UUID := auth.uid();
  v_code   claim_codes%ROWTYPE;
  v_name   TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'You must be logged in to claim a player');
  END IF;

  IF p_code IS NULL OR btrim(p_code) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid or already used claim code');
  END IF;

  -- FOR UPDATE holds the row until this transaction ends, so a second
  -- redemption of the same code waits here and then finds is_claimed = true.
  SELECT * INTO v_code
    FROM claim_codes
   WHERE code = btrim(p_code)
     AND is_claimed = false
   FOR UPDATE;

  -- Deliberately the same message for "no such code" and "already used", so a
  -- caller cannot probe which codes exist.
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid or already used claim code');
  END IF;

  IF v_code.expires_at IS NOT NULL AND v_code.expires_at < NOW() THEN
    RETURN jsonb_build_object('success', false, 'error', 'This claim code has expired');
  END IF;

  IF EXISTS (SELECT 1 FROM player_claims WHERE wom_id = v_code.wom_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'This player has already been claimed');
  END IF;

  SELECT name INTO v_name FROM members WHERE wom_id = v_code.wom_id;

  -- Someone else's claim can land between the check above and this line.
  BEGIN
    INSERT INTO player_claims (user_id, wom_id) VALUES (v_uid, v_code.wom_id);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success', false, 'error', 'This player has already been claimed');
  END;
  UPDATE claim_codes SET is_claimed = true WHERE id = v_code.id;

  RETURN jsonb_build_object(
    'success', true,
    'player_name', COALESCE(v_name, 'Unknown Player')
  );
END;
$$;

COMMIT;
