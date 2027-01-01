-- Migration: member_favorites
--
-- The drop or milestone a member is proudest of, one per character, picked on
-- their profile. Shown there, in the character's row on the Members page, and
-- in the Favorites tab on the Achievements page.
--
-- Only the service role writes: netlify/functions/user-favorite.cjs checks
-- that the caller owns the character and that RuneProfile (drops) or Wise Old
-- Man (milestones) has the pick, and takes its name and date from there.
-- Two things those sites do not always have come from the member instead:
-- the kill count, and the date of an older drop (date_by_member = true, kept
-- as midnight UTC of that day). Both are labelled that way on the site.
--
-- Everyone can read it, like the rest of the clan's records.
--
-- Until this is applied, saving a favorite answers "Could not save your
-- favorite" and the Favorites tab says it could not load. Nothing else is
-- affected.
--
-- Idempotent: safe to run again.
--
-- MUST BE APPLIED TO PRODUCTION BY HAND. Merging does not run migrations.

CREATE TABLE IF NOT EXISTS public.member_favorites (
  wom_id          INTEGER      PRIMARY KEY REFERENCES public.members(wom_id) ON DELETE CASCADE,
  kind            TEXT         NOT NULL CHECK (kind IN ('drop', 'milestone')),
  title           TEXT         NOT NULL,
  metric          TEXT,
  source          TEXT,
  achieved_at     TIMESTAMPTZ,
  date_by_member  BOOLEAN      NOT NULL DEFAULT false,
  kc              INTEGER      CHECK (kc BETWEEN 1 AND 1000000),
  picked_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

COMMENT ON COLUMN public.member_favorites.metric IS 'Milestones only: the Wise Old Man metric, which picks the icon.';
COMMENT ON COLUMN public.member_favorites.source IS 'Drops: the collection log page it came from. Milestones: what sort it is.';

ALTER TABLE public.member_favorites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_favorites FROM anon, authenticated;
GRANT SELECT ON public.member_favorites TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_favorites TO service_role;

DROP POLICY IF EXISTS member_favorites_public_read ON public.member_favorites;
CREATE POLICY member_favorites_public_read ON public.member_favorites FOR SELECT USING (true);
