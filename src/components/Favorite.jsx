import React, { useEffect, useId, useRef, useState } from "react";
import { FaStar } from "react-icons/fa";
import MetricIcon from "./MetricIcon";
import FavoritePicker from "./FavoritePicker";
import Button from "./ui/Button";
import { useFavorites } from "../hooks/useFavorites";
import { favoriteDate, favoriteMetric } from "../utils/favorites";
import { formatNumber } from "../utils/numbers";
import "./Favorite.css";

const AddedBy = ({ who }) => <span className="fav-by-member"> (added by {who})</span>;

/**
 * What the favorite is: icon, name, where and when, and the kill count.
 *
 * @param {object} props
 * @param {object} props.favorite - from useFavorites
 * @param {boolean} [props.brief] - leave out which parts the member added,
 *   where the page says it once for a whole list
 * @param {string} [props.addedBy] - "you" on a card only its owner sees
 */
export function FavoriteDetails({ favorite, brief = false, addedBy = "the member" }) {
  const date = favoriteDate(favorite);
  const kc = favorite.kc ? `${formatNumber(favorite.kc)} KC` : null;
  return (
    <div className="fav-body">
      <span className="fav-icon" aria-hidden="true">
        <MetricIcon metric={favoriteMetric(favorite)} />
      </span>
      <div>
        <div className="fav-title">{favorite.title}</div>
        {favorite.source && <div className="fav-sub">{favorite.source}</div>}
        {brief ? (
          (date || kc) && <div className="fav-sub">{[date, kc].filter(Boolean).join(" · ")}</div>
        ) : (
          <>
            {date && (
              <div className="fav-sub">
                {date}
                {favorite.date_by_member && <AddedBy who={addedBy} />}
              </div>
            )}
            {kc && (
              <div className="fav-sub">
                {kc}
                <AddedBy who={addedBy} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** A box with the "Favorite" heading. headingRef: to move focus to it. */
export function FavoriteBox({ title = "Favorite", action = null, headingRef = null, children }) {
  const headingId = useId();
  return (
    <section className="fav-box" aria-labelledby={headingId}>
      <div className="fav-head">
        <h4 id={headingId} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
          <FaStar aria-hidden="true" /> {title}
        </h4>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * A character's favorite on its owner's profile (the Achievements tab), with
 * the picker to choose or change it.
 *
 * @param {object} props
 * @param {{ wom_id: number, name: string, womrole: string }} props.member
 * @param {boolean} [props.startPicking] - open with the picker, and go to it:
 *   the side panel's card (FavoritePin) was pressed
 */
export default function FavoriteCard({ member, startPicking = false }) {
  const { favoriteOf, loading, error, saveFavorite, removeFavorite } = useFavorites();
  const [picking, setPicking] = useState(startPicking);
  const favorite = favoriteOf(member.wom_id);
  const headingRef = useRef(null);

  // The button that was pressed may be well below this, or off the screen.
  useEffect(() => {
    if (startPicking) headingRef.current?.focus();
  }, [startPicking]);

  // A character the site cannot read (a hidden one) comes without its id.
  if (loading || !member.wom_id) return null;

  if (picking) {
    return (
      <FavoriteBox title="Pick Your Favorite" headingRef={headingRef}>
        <FavoritePicker
          member={member}
          onSave={async (pick) => {
            await saveFavorite(member, pick);
            setPicking(false);
          }}
          onRemove={
            favorite &&
            (async () => {
              await removeFavorite(member.wom_id);
              setPicking(false);
            })
          }
          onClose={() => setPicking(false)}
        />
      </FavoriteBox>
    );
  }

  if (error && !favorite) {
    return (
      <FavoriteBox>
        <p className="fav-note">Could not load {member.name}&apos;s favorite. Try again later.</p>
      </FavoriteBox>
    );
  }

  return favorite ? (
    <FavoriteBox
      action={
        <button type="button" className="fav-link" aria-label="Change favorite" onClick={() => setPicking(true)}>
          Change
        </button>
      }
    >
      <FavoriteDetails favorite={favorite} />
    </FavoriteBox>
  ) : (
    <FavoriteBox>
      <div className="fav-empty">
        <p className="fav-note">Show off the drop or milestone {member.name} is proudest of.</p>
        <Button variant="secondary" size="sm" onClick={() => setPicking(true)}>
          Pick a Favorite
        </Button>
      </div>
    </FavoriteBox>
  );
}
