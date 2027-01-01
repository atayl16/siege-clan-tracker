-- Migration: path_switch_requests
--
-- When a member last asked staff to move a character to the other rank path
-- (Skiller or Combat), from their profile. The request itself is a post in
-- the staff Discord channel (netlify/functions/user-path-switch-request.cjs);
-- staff make the switch in game and the hourly sync copies the new rank.
--
-- One row per character, overwritten by its next request, so the profile can
-- show that a request is waiting and the same one is not posted again for a
-- week. posted_at is set once Discord has the post; a row without it is being
-- sent or never arrived, and does not count. The member's note is not stored.
--
-- Members read their own rows. Only the service role writes: the function
-- checks that the caller owns the character first.
--
-- Until this is applied the Request a Switch form answers "Could not send
-- your request", and nothing else is affected.
--
-- Idempotent: safe to run again.
--
-- MUST BE APPLIED TO PRODUCTION BY HAND. Merging does not run migrations.

CREATE TABLE IF NOT EXISTS public.path_switch_requests (
  wom_id        INTEGER      PRIMARY KEY REFERENCES public.members(wom_id) ON DELETE CASCADE,
  user_id       UUID         NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  to_path       TEXT         NOT NULL CHECK (to_path IN ('skiller', 'fighter')),
  requested_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  posted_at     TIMESTAMPTZ
);

-- For a database that ran this file before posted_at was added to it.
ALTER TABLE public.path_switch_requests ADD COLUMN IF NOT EXISTS posted_at TIMESTAMPTZ;

ALTER TABLE public.path_switch_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.path_switch_requests FROM anon, authenticated;
GRANT SELECT ON public.path_switch_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.path_switch_requests TO service_role;

-- users.id is the auth id for every account made on the site;
-- supabase_auth_id covers accounts linked afterwards.
DROP POLICY IF EXISTS path_switch_requests_read_own ON public.path_switch_requests;
CREATE POLICY path_switch_requests_read_own ON public.path_switch_requests
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = path_switch_requests.user_id AND u.supabase_auth_id = auth.uid()
    )
  );
