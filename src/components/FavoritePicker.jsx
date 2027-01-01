import React, { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import MetricIcon from "./MetricIcon";
import Button from "./ui/Button";
import SearchInput from "./ui/SearchInput";
import { useCharacterDrops, useCharacterMilestones } from "../hooks/useFavorites";
import { favoriteMetric } from "../utils/favorites";
import { RUNEPROFILE_GUIDE_URL, activityDate } from "../utils/runeProfile";
import { formatDate, localIsoDate } from "../utils/dates";

const SHOWN = 25;
// The day OSRS came out, and the most KC the site stores: also checked in
// netlify/functions/utils/favorites.cjs.
const FIRST_DAY = "2013-02-22";
const MAX_KC = 1000000;

/** The list rows for either kind, in one shape. */
const dropRow = (drop) => ({
  key: `${drop.id}-${drop.at}`,
  kind: "drop",
  title: drop.name,
  sources: drop.pages,
  source: drop.pages.length === 1 ? drop.pages[0] : null,
  date: activityDate(drop.at),
  pick: { kind: "drop", itemId: drop.id, at: drop.at },
});
const milestoneRow = ({ name, metric, at }) => ({
  key: `${metric}-${name}`,
  kind: "milestone",
  title: name,
  metric,
  sources: [],
  source: null,
  date: at ? new Date(at) : null,
  pick: { kind: "milestone", name, metric },
});

const line = (row) =>
  [row.source ?? (row.sources.length ? "Several places" : null), row.date ? formatDate(row.date) : "no date"]
    .filter(Boolean)
    .join(" · ");

/**
 * Choose a character's favorite: pick a drop (RuneProfile) or a milestone
 * (Wise Old Man) from what it really has, then add what those do not know.
 * Each list is fetched only when it is opened.
 *
 * @param {object} props
 * @param {{ wom_id: number, name: string }} props.member
 * @param {(pick: object) => Promise<void>} props.onSave - rejects with a message to show
 * @param {(() => Promise<void>) | null} props.onRemove - null when there is none to remove
 * @param {() => void} props.onClose
 */
export default function FavoritePicker({ member, onSave, onRemove, onClose }) {
  const [chosen, setChosen] = useState(null);
  // Kept here so Back returns to the same place in the same list.
  const [view, setView] = useState({ kind: "drop", search: "", limit: SHOWN });
  return chosen ? (
    <Details row={chosen} onSave={onSave} onBack={() => setChosen(null)} />
  ) : (
    <ChooseOne member={member} view={view} onView={setView} onChoose={setChosen} onRemove={onRemove} onClose={onClose} />
  );
}

function ChooseOne({ member, view, onView, onChoose, onRemove, onClose }) {
  const { kind, search, limit } = view;
  const setSearch = (next) => onView({ kind, search: next, limit: SHOWN });
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState(null);
  const drops = useCharacterDrops(kind === "drop" ? member.name : null);
  const milestones = useCharacterMilestones(kind === "milestone" ? member.wom_id : null);

  const { loading, error } = kind === "drop" ? drops : milestones;
  const notOnRuneProfile = kind === "drop" && !drops.found;
  const rows = kind === "drop" ? drops.drops.map(dropRow) : milestones.milestones.map(milestoneRow);
  const term = search.toLowerCase().trim();
  const found = term
    ? rows.filter((r) => [r.title, ...r.sources].some((text) => text.toLowerCase().includes(term)))
    : rows;

  const show = (next) => onView({ kind: next, search: "", limit: SHOWN });
  const remove = async () => {
    setRemoving(true);
    setRemoveError(null);
    try {
      await onRemove();
    } catch (err) {
      setRemoveError(err.message);
      setRemoving(false);
    }
  };

  return (
    <>
      <div className="fav-chips" role="group" aria-label="What to pick from">
        <button type="button" aria-pressed={kind === "drop"} onClick={() => show("drop")}>
          Drops
        </button>
        <button type="button" aria-pressed={kind === "milestone"} onClick={() => show("milestone")}>
          Milestones
        </button>
      </div>

      {loading && <p className="fav-note">Loading...</p>}
      {error && (
        <p className="fav-error" role="alert">
          Could not load {member.name}&apos;s {kind === "drop" ? "drops from RuneProfile" : "milestones from Wise Old Man"}.
          Try again in a few minutes.
        </p>
      )}
      {notOnRuneProfile && (
        <p className="fav-note">
          {member.name} is not on RuneProfile, which is where drops come from. Install its RuneLite plugin (
          <a href={RUNEPROFILE_GUIDE_URL} target="_blank" rel="noopener noreferrer">
            how to set it up
          </a>
          ), or pick a milestone instead.
        </p>
      )}

      {!loading && !error && !notOnRuneProfile && (
        <>
          <SearchInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch("")}
            placeholder={kind === "drop" ? "Search drops or bosses..." : "Search milestones..."}
          />
          {found.length ? (
            <ul className="fav-list">
              {found.slice(0, limit).map((row) => (
                <li key={row.key}>
                  <span className="fav-icon is-small" aria-hidden="true">
                    <MetricIcon metric={favoriteMetric(row)} />
                  </span>
                  <span className="fav-list-text">
                    <b>{row.title}</b>
                    <small>{line(row)}</small>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={`Pick ${row.title}, ${line(row)}`}
                    onClick={() => onChoose(row)}
                    disabled={removing}
                  >
                    Pick
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fav-note">Nothing found.</p>
          )}
          {found.length > limit && (
            <button type="button" className="fav-link fav-more" onClick={() => onView({ ...view, limit: limit + SHOWN })}>
              Show More
            </button>
          )}
          <p className="fav-note">
            {kind === "drop"
              ? "From RuneProfile. Older drops have no date, so you can add it yourself."
              : "From Wise Old Man. Older milestones have no date, so you can add it yourself."}
          </p>
        </>
      )}

      {removeError && (
        <p className="fav-error" role="alert">
          {removeError}
        </p>
      )}
      <div className="fav-buttons">
        <Button variant="secondary" size="sm" onClick={onClose} disabled={removing}>
          Cancel
        </Button>
        {onRemove && (
          <Button variant="danger" size="sm" onClick={remove} disabled={removing}>
            {removing ? "Removing..." : "Remove Favorite"}
          </Button>
        )}
      </div>
    </>
  );
}

function Details({ row, onSave, onBack }) {
  const id = useId();
  const titleRef = useRef(null);
  const [source, setSource] = useState(row.source ?? "");
  const [date, setDate] = useState("");
  const [kc, setKc] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const isDrop = row.kind === "drop";

  // The Pick button that was pressed is gone; carry on from here.
  useEffect(() => titleRef.current?.focus(), []);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({
        ...row.pick,
        ...(row.date ? {} : { date: date || null }),
        ...(isDrop ? { source: source || null, kc: kc ? Number(kc) : null } : {}),
      });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save}>
      <div className="fav-body">
        <span className="fav-icon" aria-hidden="true">
          <MetricIcon metric={favoriteMetric({ ...row, source })} />
        </span>
        <div>
          <div className="fav-title" ref={titleRef} tabIndex={-1}>
            {row.title}
          </div>
          <div className="fav-sub">{line(row)}</div>
        </div>
      </div>

      {row.sources.length > 1 && (
        <>
          <label htmlFor={`${id}-source`}>Where You Got It (Optional)</label>
          <select id={`${id}-source`} value={source} onChange={(e) => setSource(e.target.value)} disabled={saving}>
            <option value="">Not sure</option>
            {row.sources.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </>
      )}
      {!row.date && (
        <>
          <label htmlFor={`${id}-date`}>{isDrop ? "When You Got It" : "When You Reached It"} (Optional)</label>
          <input
            id={`${id}-date`}
            type="date"
            min={FIRST_DAY}
            max={localIsoDate()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            disabled={saving}
          />
        </>
      )}
      {isDrop && (
        <>
          <label htmlFor={`${id}-kc`}>Kill Count When You Got It (Optional)</label>
          <input
            id={`${id}-kc`}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_KC}
            step={1}
            value={kc}
            onChange={(e) => setKc(e.target.value)}
            disabled={saving}
          />
        </>
      )}
      {(isDrop || !row.date) && (
        <p className="fav-note">
          {isDrop && !row.date
            ? "The date and kill count show as added by you."
            : `The ${isDrop ? "kill count" : "date"} shows as added by you.`}
        </p>
      )}
      <p className="fav-note">
        Everyone can see your favorite, on the Members page and with{" "}
        <Link to="/achievements?tab=favorites">everyone else&apos;s</Link>.
      </p>

      {error && (
        <p className="fav-error" role="alert">
          {error}
        </p>
      )}
      <div className="fav-buttons">
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Saving..." : "Save Favorite"}
        </Button>
        <Button variant="secondary" size="sm" onClick={onBack} disabled={saving}>
          Back
        </Button>
      </div>
    </form>
  );
}
