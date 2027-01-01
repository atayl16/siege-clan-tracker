import React from "react";
import { FavoriteDetails } from "./Favorite";
import { useFavorites } from "../hooks/useFavorites";
import "./Favorite.css";

const pickedAt = (favorite) => new Date(favorite.picked_at).getTime();

/**
 * Profile side card: the member's favorite drop or milestone. It only shows
 * one; choosing happens on the Achievements tab, where there is room for it.
 *
 * It is the main's, whichever character is being looked at. Without one, it
 * is the latest picked for another of their characters, with its name.
 *
 * @param {object} props
 * @param {Array<{ wom_id?: number, name: string }>} props.characters - the
 *   member's characters, main first
 * @param {(womId: number) => void} props.onPick - open the picker for one
 */
export default function FavoritePin({ characters, onPick }) {
  const { favoriteOf, loading, error } = useFavorites();
  // A character the site cannot read (a hidden one) comes without its id.
  const own = characters.filter((c) => c?.wom_id);
  const [main, ...others] = own;
  const favorite =
    main &&
    (favoriteOf(main.wom_id) ??
      others
        .map((c) => favoriteOf(c.wom_id))
        .filter(Boolean)
        .sort((a, b) => pickedAt(b) - pickedAt(a))[0]);

  // Could not load: the Achievements tab says so, so nothing is needed here.
  if (!main || loading || (error && !favorite)) return null;

  const owner = favorite && own.find((c) => Number(c.wom_id) === Number(favorite.wom_id));
  return (
    <section className="fav-pin" aria-labelledby="fav-pin-h">
      <div className="fav-pin-head">
        <h3 id="fav-pin-h">Your Favorite</h3>
        {favorite && (
          <button type="button" className="fav-link" aria-label="Change favorite" onClick={() => onPick(owner.wom_id)}>
            Change
          </button>
        )}
      </div>
      {favorite ? (
        <>
          <FavoriteDetails favorite={favorite} addedBy="you" />
          {owner !== main && <p className="fav-pin-note">{owner.name}</p>}
        </>
      ) : (
        <p className="fav-pin-note">
          <button type="button" className="fav-link" onClick={() => onPick(main.wom_id)}>
            Pick the drop or milestone
          </button>{" "}
          you are proudest of.
        </p>
      )}
    </section>
  );
}
