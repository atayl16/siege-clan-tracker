import React, { useId, useState } from "react";
import Button from "./ui/Button";
import ProgressBar from "./ui/ProgressBar";
import { ClanIcon, GemIcon } from "./RankIcons";
import { RANK_PATHS, otherPath, rankPathOf, standingOnPath } from "../utils/rankUtils";
import { waitingSwitch } from "../hooks/usePathSwitch";
import { formatNumber } from "../utils/numbers";
import { formatDate } from "../utils/dates";
import { titleize } from "../utils/stringUtils";
import "./CharacterRank.css";

// Also NOTE_LIMIT in netlify/functions/utils/pathSwitch.cjs.
const NOTE_LIMIT = 500;

function Rank({ name }) {
  const isGem = RANK_PATHS.skiller.names.includes(name);
  return (
    <span className="char-rank-name">
      {isGem ? <GemIcon gemType={name} /> : <ClanIcon name={name} />}
      {name}
    </span>
  );
}

// EHB has decimals: round what they have down and what is left up, so nobody
// is told "0 to go" before they get there.
const have = (next) => formatNumber(Math.floor(next.value));
const toGo = (next) => formatNumber(Math.ceil(next.remaining));

/** The rank a character would have on a path it is not on. */
function OtherPathRank({ member, path }) {
  const { rank, next } = standingOnPath(member, path);
  return (
    <div className="char-rank-other">
      <div className="char-rank-label">On the {RANK_PATHS[path].label}</div>
      <Rank name={rank} />
      <div className="char-rank-detail">
        {next ? `${have(next)} ${next.unit}, ${toGo(next)} to ${next.rank}` : "The top rank on this path"}
      </div>
    </div>
  );
}

/**
 * A character's clan rank: how far the next one is, the rank it would have on
 * the other path, and a form to ask staff to switch it over.
 *
 * @param {object} props
 * @param {object} props.member - wom_id, name, womrole, current_xp, first_xp, current_lvl, ehb
 * @param {Array} props.requests - from usePathSwitch
 * @param {Function} props.requestSwitch - from usePathSwitch
 */
export default function CharacterRank({ member, requests, requestSwitch }) {
  const headingId = useId();
  const path = rankPathOf(member?.womrole);

  if (!member?.womrole) return null;

  if (!path) {
    return (
      <section className="char-rank" aria-labelledby={headingId}>
        <h4 id={headingId}>Clan Rank</h4>
        <p className="char-rank-note">
          <strong>{titleize(member.womrole)}</strong> is not on a rank path. This is where {member.name} would be on
          each.
        </p>
        <div className="char-rank-paths">
          <OtherPathRank member={member} path="skiller" />
          <OtherPathRank member={member} path="fighter" />
        </div>
      </section>
    );
  }

  const { rank, earned, next } = standingOnPath(member, path);
  return (
    <section className="char-rank" aria-labelledby={headingId}>
      <h4 id={headingId}>Clan Rank</h4>
      <div className="char-rank-row">
        <div>
          <div className="char-rank-label">{RANK_PATHS[path].label}</div>
          <Rank name={rank} />
        </div>
        {next && (
          <div className="char-rank-next">
            <div className="char-rank-label">Next Rank</div>
            <Rank name={next.rank} />
          </div>
        )}
      </div>

      {next ? (
        <>
          <ProgressBar value={next.percent} showPercentage={false} animated={false} />
          <div className="char-rank-row char-rank-detail">
            <span>
              {have(next)} of {formatNumber(next.at)} {next.unit}
            </span>
            <span>{toGo(next)} to go</span>
          </div>
        </>
      ) : (
        <p className="char-rank-note">That&apos;s the top rank on this path.</p>
      )}
      {earned && (
        <p className="char-rank-note">
          You&apos;ve earned <strong>{earned}</strong>.{" "}
          {/* Staff are alerted to ranks earned by XP or EHB, but not to Maxed (rankPromotionFor). */}
          {earned === "Maxed"
            ? "Let a staff member know on Discord so they can give it to you."
            : "Staff give ranks in game, so it can take a little while to show here."}
        </p>
      )}

      <SwitchPath member={member} toPath={otherPath(path)} requests={requests} requestSwitch={requestSwitch} />
    </section>
  );
}

function SwitchPath({ member, toPath, requests, requestSwitch }) {
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const waiting = waitingSwitch(requests, member.wom_id, toPath);

  const send = async (e) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      await requestSwitch({ womId: member.wom_id, toPath, note: note.trim() });
      setOpen(false);
      setNote("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="char-rank-switch">
      <div className="char-rank-row">
        <OtherPathRank member={member} path={toPath} />
        {!waiting && !open && (
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            Request a Switch
          </Button>
        )}
      </div>

      {waiting && (
        <p className="char-rank-note" role="status">
          You asked to switch on {formatDate(waiting.requestedAt)}. Staff have your request on Discord, and the new
          rank shows here once they&apos;ve changed it in game. If nothing has happened by{" "}
          {formatDate(waiting.askAgainAt)}, you can ask again.
        </p>
      )}

      {!waiting && open && (
        <form className="char-rank-form" onSubmit={send}>
          <p className="char-rank-note">
            This asks staff on Discord to move {member.name} to the {RANK_PATHS[toPath].label}. They see its rank on
            each path and your note.
          </p>
          <label htmlFor={noteId}>Note to Staff (Optional)</label>
          <textarea
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={NOTE_LIMIT}
            rows={3}
            disabled={sending}
          />
          {error && (
            <p className="char-rank-error" role="alert">
              {error}
            </p>
          )}
          <div className="char-rank-buttons">
            <Button type="submit" size="sm" disabled={sending}>
              {sending ? "Sending..." : "Send Request"}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={sending}
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
