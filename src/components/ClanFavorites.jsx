import React, { useState } from "react";
import { Link } from "react-router";
import SearchInput from "./ui/SearchInput";
import { RankIcon } from "./RankIcons";
import { FavoriteDetails } from "./Favorite";
import { useFavorites } from "../hooks/useFavorites";
import { newestFirst } from "../utils/favorites";

/**
 * The Achievements page's Favorites tab: every member's favorite drop or
 * milestone, newest first. Nothing is asked of RuneProfile or Wise Old Man;
 * each favorite was saved when it was picked.
 */
export default function ClanFavorites() {
  const { favorites, loading, error } = useFavorites();
  const [searchTerm, setSearchTerm] = useState("");

  const listed = favorites.filter((f) => f.members && !f.members.hidden && !f.members.left_date);
  const term = searchTerm.toLowerCase().trim();
  const shown = newestFirst(listed).filter(
    (f) => !term || [f.members.name, f.title, f.source].some((text) => (text || "").toLowerCase().includes(term))
  );

  return (
    <>
      <div className="ui-content-header achievements-tab-toolbar">
        <div className="ui-actions-container">
          <SearchInput
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onClear={() => setSearchTerm("")}
            placeholder="Search favorites or players..."
          />
        </div>
      </div>
      <div className="ui-section-container achievement-activity">
        {loading && (
          <div className="ui-loading-container">
            <div className="ui-loading-spinner"></div>
            <div className="ui-loading-text">Loading favorites...</div>
          </div>
        )}
        {error && !listed.length && (
          <p className="achievement-activity-note">Could not load favorites. Try again later.</p>
        )}
        {!loading && !error && !listed.length && <p className="achievement-activity-note">No favorites yet.</p>}
        {listed.length > 0 && !shown.length && <p className="achievement-activity-note">Nothing found.</p>}
        {shown.length > 0 && (
          <ul className="fav-grid">
            {shown.map((favorite) => (
              <li key={favorite.wom_id} className="fav-card">
                <div className="fav-who">
                  <RankIcon womrole={favorite.members.womrole} />
                  {favorite.members.name}
                </div>
                <FavoriteDetails favorite={favorite} brief />
              </li>
            ))}
          </ul>
        )}
        <p className="achievement-activity-note">
          {shown.length > 0 && "Members add kill counts, and the dates of older drops, themselves. "}
          <Link to="/profile?tab=achievements">Pick your favorite</Link> on your profile.
        </p>
      </div>
    </>
  );
}
