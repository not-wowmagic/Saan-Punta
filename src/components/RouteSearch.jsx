import React, { useState, useEffect, useRef, useMemo, useCallback, memo } from 'react';
import { ArrowUpDown, GraduationCap, Settings, ChevronDown, ChevronUp, Link2, Check, X, Star, LocateFixed } from './icons';
import { PROFILE_LIST, ROUTING_PROFILES, ALL_MODES } from '../utils/profiles';
import { MODE_LABELS } from '../utils/constants';
import { buildShareUrl } from '../utils/route-url';
import { MAX_FARE_CAP, MAX_WALK_CAP, formatCap, validateCapInput } from '../utils/caps';
import { MAX_FAVORITES, isFavorite } from '../utils/persistence';
import { copyTextToClipboard } from '../utils/clipboard';
import { GeolocationError, geolocationErrorMessage, getCurrentPosition } from '../utils/geolocation';
import { describeNearestStop, findNearestNode } from '../utils/nearest-node';
import SearchableDropdown from './SearchableDropdown';

/**
 * @typedef {Object} Props
 * @property {import('../utils/types.js').TransitNode[]} nodes
 * @property {string} startNode
 * @property {(value: string) => void} setStartNode
 * @property {string} destinationNode
 * @property {(value: string) => void} setDestinationNode
 * @property {boolean} isDiscounted
 * @property {(value: boolean) => void} setIsDiscounted
 * @property {'shared'|'special'} tricycleMode
 * @property {(value: 'shared'|'special') => void} setTricycleMode
 * @property {'aircon'|'ordinary'} busPreference
 * @property {(value: 'aircon'|'ordinary') => void} setBusPreference
 * @property {'svc'|'sjt'} trainPreference
 * @property {(value: 'svc'|'sjt') => void} setTrainPreference
 * @property {import('../utils/types.js').RoutingProfileId} profileId
 * @property {(value: import('../utils/types.js').RoutingProfileId) => void} setProfileId
 * @property {number} [maxFare]
 * @property {(value: number|undefined) => void} setMaxFare
 * @property {number} [maxWalkDistanceKm]
 * @property {(value: number|undefined) => void} setMaxWalkDistanceKm
 * @property {import('../utils/types.js').TransportMode[]} excludedModes
 * @property {(value: import('../utils/types.js').TransportMode[]) => void} setExcludedModes
 * @property {string} [routeSignature] Selected route identity for share links.
 * @property {import('../utils/persistence.js').RecentSearchEntry[]} [recentSearches]
 * @property {(entry: import('../utils/persistence.js').RecentSearchEntry) => void} [onSelectRecent]
 * @property {(entry: import('../utils/persistence.js').RecentSearchEntry) => boolean} [onRemoveRecent]
 * @property {() => boolean} [onClearRecents]
 * @property {import('../utils/persistence.js').FavoriteEntry[]} [favorites]
 * @property {() => boolean} [onToggleFavorite] Returns false when storage refused the write.
 * @property {(entry: import('../utils/persistence.js').FavoriteEntry) => boolean} [onRemoveFavorite]
 * @property {(entry: import('../utils/persistence.js').FavoriteEntry) => void} [onSelectFavorite]
 */

/**
 * One validated cap input. Keeps the user's draft text (so invalid input is
 * visible and explained, never silently swallowed) while committing only
 * empty or valid values upward. The draft re-syncs when the stored value
 * changes from outside (share-link restore, empty-state clear).
 *
 * @param {{id: string, label: string, unit: string, value: number|undefined, max: number, errorText: string, onChange: (value: number|undefined) => void}} props
 * @returns {import('react').JSX.Element}
 */
function CapField({ id, label, unit, value, max, errorText, onChange }) {
  const [draft, setDraft] = useState(() => formatCap(value));
  const [syncedValue, setSyncedValue] = useState(value);
  const [showError, setShowError] = useState(false);
  const commitTimer = useRef(/** @type {number | null} */ (null));
  // Adjust the draft during render when the stored cap changes from outside
  // (share-link restore, empty-state clear). Typing commits the same value it
  // already shows, so no adjustment fires mid-edit.
  if (value !== syncedValue) {
    setSyncedValue(value);
    setDraft(formatCap(value));
    setShowError(false);
  }
  const result = validateCapInput(draft, max);
  const invalid = result.status === 'invalid' && showError;
  const errorId = `${id}-error`;
  // A lone '.' / '-' is not a number at all; a trailing dot on digits ("50.")
  // already parses as 50, so it must commit rather than be discarded on blur.
  const incomplete = /^\s*(-|\.)\s*$/.test(draft);

  const clearTimer = () => {
    if (commitTimer.current !== null) {
      clearTimeout(commitTimer.current);
      commitTimer.current = null;
    }
  };

  /** @param {string} text */
  const commit = (text) => {
    const next = validateCapInput(text, max);
    if (next.status === 'empty') {
      setShowError(false);
      if (value !== undefined) {
        onChange(undefined);
      }
      return;
    }
    if (next.status === 'valid') {
      setShowError(false);
      if (next.value !== value) {
        onChange(next.value);
      }
      return;
    }
    if (!incomplete) {
      setShowError(true);
    }
  };

  // Committing on every keystroke flashed caps like "4" while typing "45"
  // and could announce a bogus zero-route state. Commit after a short idle,
  // or immediately on blur/Enter; invalid text only explains itself once the
  // user pauses.
  useEffect(() => clearTimer, []);

  /** @param {string} text */
  const handleChange = (text) => {
    setDraft(text);
    setShowError(false);
    clearTimer();
    commitTimer.current = window.setTimeout(() => commit(text), 450);
  };

  return (
    <div className="caps-field">
      <label className="caps-label" htmlFor={id}>
        {label} ({unit})
      </label>
      <div className={`caps-input-wrap ${invalid ? 'is-invalid' : ''}`}>
        <input
          id={id}
          className="caps-input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="No limit"
          value={draft}
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(e) => handleChange(e.target.value)}
          onBlur={() => {
            clearTimer();
            if (incomplete) {
              // A pending '.'/'-' is not a value: leave the field empty/clear.
              setDraft('');
              setShowError(false);
              if (value !== undefined) {
                onChange(undefined);
              }
              return;
            }
            commit(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              clearTimer();
              if (incomplete) {
                setDraft('');
                setShowError(false);
                if (value !== undefined) {
                  onChange(undefined);
                }
                return;
              }
              commit(draft);
            }
          }}
        />
        {draft !== '' && (
          <button
            type="button"
            className="caps-clear-btn"
            aria-label={`Clear ${label.toLowerCase()} limit`}
            title="Clear limit"
            onClick={() => {
              clearTimer();
              setDraft('');
              setShowError(false);
              if (value !== undefined) {
                onChange(undefined);
              }
            }}
          >
            <X size={16} />
          </button>
        )}
      </div>
      {invalid && (
        <p className="caps-error" id={errorId} role="alert">
          {errorText}
        </p>
      )}
    </div>
  );
}

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
function RouteSearch(props) {
  const {
    nodes,
    startNode,
    setStartNode,
    destinationNode,
    setDestinationNode,
    isDiscounted,
    setIsDiscounted,
    tricycleMode,
    setTricycleMode,
    busPreference,
    setBusPreference,
    trainPreference,
    setTrainPreference,
    profileId,
    setProfileId,
    maxFare,
    setMaxFare,
    maxWalkDistanceKm,
    setMaxWalkDistanceKm,
    excludedModes,
    setExcludedModes,
    routeSignature,
    recentSearches = [],
    onSelectRecent,
    onRemoveRecent,
    onClearRecents,
    favorites = [],
    onToggleFavorite,
    onRemoveFavorite,
    onSelectFavorite
  } = props;
  const [isPreferencesOpen, setIsPreferencesOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  // Separate polite status for the copy outcome (PR-11 slice 4): the
  // button keeps its visible text as its accessible name; the result is
  // announced here instead of via aria-live on the button itself.
  const [copyStatus, setCopyStatus] = useState('');
  const copiedTimer = useRef(/** @type {number | null} */ (null));
  // Favorites feedback (PR-13 slice 2). One message serves as the visible
  // hint AND the polite announcement: the region stays mounted and only its
  // text changes, so a repeated message is still announced reliably.
  const [actionMessage, setActionMessage] = useState('');
  const [isLocating, setIsLocating] = useState(false);

  const handleCopyShareLink = async () => {
    const url = buildShareUrl(`${window.location.origin}${window.location.pathname}`, {
      startNode,
      destinationNode,
      profileId,
      isDiscounted,
      maxFare,
      maxWalkDistanceKm,
      tricycleMode,
      busPreference,
      trainPreference,
      excludedModes,
      routeSignature
    });
    const copied = await copyTextToClipboard(url);
    setLinkCopied(copied);
    setCopyStatus(copied ? 'Link copied to clipboard' : 'Copy failed. The share link could not be copied automatically.');
    if (copiedTimer.current) {
      clearTimeout(copiedTimer.current);
    }
    copiedTimer.current = setTimeout(() => { setLinkCopied(false); setCopyStatus(''); }, 2500);
  };

  const pairComplete = startNode !== '' && destinationNode !== '' && startNode !== destinationNode;
  const pairSaved = pairComplete && isFavorite(favorites, { from: startNode, to: destinationNode });

  // Toggle the current pair. A full list is refused in the data layer, so
  // the copy here says why instead of pretending the save worked (PR-13
  // decision: reject the 11th, never silently evict a saved trip).
  const handleToggleFavorite = () => {
    if (!pairComplete) {
      return;
    }
    if (pairSaved) {
      const removed = onToggleFavorite?.() !== false;
      setActionMessage(
        removed ? 'Removed from saved trips.' : 'Could not remove this trip: your browser blocked storage.'
      );
      return;
    }
    if (favorites.length >= MAX_FAVORITES) {
      setActionMessage(`Saved trips are full (${MAX_FAVORITES}). Remove one to save another.`);
      return;
    }
    const saved = onToggleFavorite?.() !== false;
    setActionMessage(
      saved ? 'Saved this trip.' : 'Could not save this trip: your browser blocked storage.'
    );
  };

  // Focus after a chip/row unmounts goes to the panel itself, never to the
  // start combobox: focusing that input opens its listbox (onFocus), which
  // would leave the user inside an open dropdown after a removal.
  const focusSearchPanel = () => {
    window.setTimeout(() => document.getElementById('route-search-panel')?.focus(), 0);
  };

  const handleRemoveFavorite = (/** @type {import('../utils/persistence.js').FavoriteEntry} */ entry) => {
    const removed = onRemoveFavorite?.(entry) !== false;
    setActionMessage(
      removed ? 'Removed from saved trips.' : 'Could not remove this trip: your browser blocked storage.'
    );
    if (removed) {
      // The removed chip (and possibly the whole row) unmounts; a failed
      // write keeps the chip and the focus where the user left it.
      focusSearchPanel();
    }
  };

  // Recent-search curation (PR-13 slice 3). The confirmation is the
  // browser's own honest confirm dialog rather than a snackbar/undo
  // redesign: one destructive action, one clear question.
  const handleRemoveRecent = (/** @type {import('../utils/persistence.js').RecentSearchEntry} */ entry) => {
    const removed = onRemoveRecent?.(entry) !== false;
    setActionMessage(
      removed
        ? 'Removed from recent searches.'
        : 'Could not remove this recent search: your browser blocked storage.'
    );
    if (removed) {
      focusSearchPanel();
    }
  };

  const handleClearRecents = () => {
    if (!window.confirm('Clear all recent searches?')) {
      return;
    }
    const cleared = onClearRecents?.() !== false;
    setActionMessage(
      cleared
        ? 'Recent searches cleared.'
        : 'Could not clear recent searches: your browser blocked storage.'
    );
    if (cleared) {
      focusSearchPanel();
    }
  };

  // "Use my location" (PR-13 slices 6-7+10): resolve one real platform fix,
  // snap to the nearest shipped stop only inside the 500 m radius, and
  // otherwise say exactly why nothing was filled. While resolving, the
  // button is disabled so a second request can't race the first.
  const handleUseLocation = async () => {
    setActionMessage('');
    setIsLocating(true);
    try {
      const fix = await getCurrentPosition();
      const nearest = findNearestNode(nodes, fix);
      if (nearest === null) {
        setActionMessage('No transit stops are available yet. Choose a stop manually.');
        return;
      }
      const verdict = describeNearestStop(nearest);
      if (!verdict.withinThreshold) {
        setActionMessage(verdict.message);
        return;
      }
      const fillsStart = startNode === '';
      setActionMessage(`${verdict.message} ${fillsStart ? 'Starting point set.' : 'Destination set.'}`);
      if (fillsStart) {
        setStartNode(nearest.node.id);
      } else {
        setDestinationNode(nearest.node.id);
      }
    } catch (error) {
      setActionMessage(
        error instanceof GeolocationError ? error.message : geolocationErrorMessage('unknown')
      );
    } finally {
      setIsLocating(false);
    }
  };

  // Feedback is transient: the hint clears itself so a stale "Saved this
  // trip." cannot be mistaken for the current state. The live region keeps
  // its node across clears, so the next message is announced again.
  const actionTimer = useRef(/** @type {number | null} */ (null));
  useEffect(() => {
    if (actionMessage === '') {
      return;
    }
    if (actionTimer.current !== null) {
      clearTimeout(actionTimer.current);
    }
    actionTimer.current = window.setTimeout(() => setActionMessage(''), 6000);
    return () => {
      if (actionTimer.current !== null) {
        clearTimeout(actionTimer.current);
        actionTimer.current = null;
      }
    };
  }, [actionMessage]);

  const handleSwap = () => {
    const temp = startNode;
    setStartNode(destinationNode);
    setDestinationNode(temp);
  };

  // Convert nodes list to the format expected by SearchableDropdown
  const dropdownOptions = useMemo(
    () => nodes.map(node => ({
      value: node.id,
      label: node.name
    })),
    [nodes]
  );

  const nodeNameById = useMemo(
    () => Object.fromEntries(nodes.map(node => [node.id, node.name])),
    [nodes]
  );
  const recentName = useCallback(
    /** @param {string} id @returns {string} */
    (id) => nodeNameById[id] ?? id,
    [nodeNameById]
  );

  const activeProfile = ROUTING_PROFILES[profileId];
  const profileExcludedModes = activeProfile.excludedModes ?? [];
  /** @param {import('../utils/types.js').TransportMode} mode */
  const toggleExcludedMode = (mode) => {
    setExcludedModes(
      excludedModes.includes(mode)
        ? excludedModes.filter((entry) => entry !== mode)
        : [...excludedModes, mode]
    );
  };

  return (
    <div className="search-container glass-card animate-fade-in" id="route-search-panel" tabIndex={-1}>
      <div className="search-header">
        <h2 className="section-title">Plan Your Commute</h2>
        <p className="section-subtitle">Search locations in Valenzuela & Caloocan</p>
      </div>

      <div className="search-inputs">
        <div className="input-group">
          <label htmlFor="start-node-select" className="input-label" id="start-node-select-label">
            Starting Point
          </label>
          <SearchableDropdown
            id="start-node-select"
            options={dropdownOptions}
            value={startNode}
            onChange={setStartNode}
            placeholder="Search starting location..."
            clearLabel="Clear starting point"
          />
        </div>

        <div className="swap-button-container">
          <button
            type="button"
            className="swap-btn"
            onClick={handleSwap}
            aria-label="Swap starting point and destination"
            title="Swap locations"
          >
            <ArrowUpDown size={18} />
          </button>
        </div>

        <div className="input-group">
          <label htmlFor="dest-node-select" className="input-label" id="dest-node-select-label">
            Destination
          </label>
          <SearchableDropdown
            id="dest-node-select"
            options={dropdownOptions}
            value={destinationNode}
            onChange={setDestinationNode}
            placeholder="Search destination..."
            clearLabel="Clear destination"
          />
        </div>
      </div>

      <div className="search-actions">
        <button
          type="button"
          className="pref-btn action-btn"
          onClick={handleUseLocation}
          disabled={isLocating}
        >
          <LocateFixed size={16} /> {isLocating ? 'Locating…' : 'Use my location'}
        </button>
        <button
          type="button"
          className={`pref-btn action-btn ${pairSaved ? 'active' : ''}`}
          aria-pressed={pairSaved}
          disabled={!pairComplete}
          title={pairComplete ? 'Save this trip for one-tap reuse' : 'Choose two different stops first'}
          onClick={handleToggleFavorite}
        >
          <Star size={16} /> Save this trip
        </button>
      </div>

      {favorites.length > 0 && (
        <div id="favorites-row" className="recent-searches" role="group" aria-labelledby="favorites-label">
          <span className="input-label" id="favorites-label">Saved trips</span>
          <div className="recent-searches-row">
            {favorites.map((entry) => (
              <div className="search-chip" key={`${entry.from}->${entry.to}`}>
                <button
                  type="button"
                  className="pref-btn search-chip-main"
                  onClick={() => onSelectFavorite?.(entry)}
                  aria-label={`Run saved trip: ${recentName(entry.from)} → ${recentName(entry.to)}`}
                  title={`${recentName(entry.from)} to ${recentName(entry.to)}`}
                >
                  <Star size={12} className="chip-star" />
                  <span className="recent-search-chip-text">
                    {recentName(entry.from)} → {recentName(entry.to)}
                  </span>
                </button>
                <button
                  type="button"
                  className="chip-remove-btn"
                  onClick={() => handleRemoveFavorite(entry)}
                  aria-label={`Remove saved trip from ${recentName(entry.from)} to ${recentName(entry.to)}`}
                  title="Remove from saved trips"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* PR-20: #search-actions-status below mirrors this text as the polite
          live region; aria-hidden keeps a screen reader from reading the
          same message twice (once as a live announcement, once as static
          text when navigating past it). */}
      {actionMessage !== '' && <p className="search-hint" aria-hidden="true">{actionMessage}</p>}
      <span className="sr-only" role="status" aria-live="polite" id="search-actions-status">
        {actionMessage}
      </span>

      {recentSearches.length > 0 && (
        <div id="recent-searches" className="recent-searches" role="group" aria-labelledby="recent-searches-label">
          <div className="chips-header">
            <span className="input-label" id="recent-searches-label">Recent searches</span>
            <button
              type="button"
              className="chips-clear-btn"
              onClick={handleClearRecents}
              aria-label="Clear all recent searches"
            >
              Clear all
            </button>
          </div>
          <div className="recent-searches-row">
            {recentSearches.map((entry) => (
              <div className="search-chip" key={`${entry.from}->${entry.to}`}>
                <button
                  type="button"
                  className="pref-btn search-chip-main"
                  onClick={() => onSelectRecent?.(entry)}
                  aria-label={`Re-run search: ${recentName(entry.from)} → ${recentName(entry.to)}`}
                  title={`${recentName(entry.from)} to ${recentName(entry.to)}`}
                >
                  <span className="recent-search-chip-text">
                    {recentName(entry.from)} → {recentName(entry.to)}
                  </span>
                </button>
                <button
                  type="button"
                  className="chip-remove-btn"
                  onClick={() => handleRemoveRecent(entry)}
                  aria-label={`Remove recent search from ${recentName(entry.from)} to ${recentName(entry.to)}`}
                  title="Remove from recent searches"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Transport Preferences Panel */}
      <div className="preferences-wrapper">
        <button
          type="button"
          className="preferences-toggle-btn"
          onClick={() => setIsPreferencesOpen(!isPreferencesOpen)}
          aria-expanded={isPreferencesOpen}
          aria-controls="transport-preferences-content"
        >
          <span className="toggle-label-text">
            <Settings size={16} /> Fares & Transport Preferences
          </span>
          {isPreferencesOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {isPreferencesOpen && (
          <div
            className="preferences-content animate-slide-down"
            id="transport-preferences-content"
          >
            <div className="preference-item">
              <span className="preference-title" id="routing-profile-label">Routing Profile:</span>
              <div
                className="preference-options-row profile-options-row"
                role="group"
                aria-labelledby="routing-profile-label"
              >
                {PROFILE_LIST.map(profile => (
                  <button
                    key={profile.id}
                    type="button"
                    className={`pref-btn ${profileId === profile.id ? 'active' : ''}`}
                    onClick={() => setProfileId(profile.id)}
                    aria-pressed={profileId === profile.id}
                  >
                    {profile.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tricycle preference (PR-11 slice 8: group label + pressed
                state, matching the Routing Profile pattern above) */}
            <div className="preference-item">
              <span className="preference-title" id="tricycle-mode-label">Tricycle Fare Mode:</span>
              <div className="preference-options-row" role="group" aria-labelledby="tricycle-mode-label">
                <button
                  type="button"
                  className={`pref-btn ${tricycleMode === 'shared' ? 'active' : ''}`}
                  onClick={() => setTricycleMode('shared')}
                  aria-pressed={tricycleMode === 'shared'}
                >
                  Shared (Regular)
                </button>
                <button
                  type="button"
                  className={`pref-btn ${tricycleMode === 'special' ? 'active' : ''}`}
                  onClick={() => setTricycleMode('special')}
                  aria-pressed={tricycleMode === 'special'}
                >
                  Special (Solo)
                </button>
              </div>
            </div>

            {/* Bus preference */}
            <div className="preference-item">
              <span className="preference-title" id="bus-preference-label">Bus Class:</span>
              <div className="preference-options-row" role="group" aria-labelledby="bus-preference-label">
                <button
                  type="button"
                  className={`pref-btn ${busPreference === 'aircon' ? 'active' : ''}`}
                  onClick={() => setBusPreference('aircon')}
                  aria-pressed={busPreference === 'aircon'}
                >
                  Aircon Bus
                </button>
                <button
                  type="button"
                  className={`pref-btn ${busPreference === 'ordinary' ? 'active' : ''}`}
                  onClick={() => setBusPreference('ordinary')}
                  aria-pressed={busPreference === 'ordinary'}
                >
                  Ordinary Bus
                </button>
              </div>
            </div>

            {/* Train preference */}
            <div className="preference-item">
              <span className="preference-title" id="train-preference-label">Train Ticket Type:</span>
              <div className="preference-options-row" role="group" aria-labelledby="train-preference-label">
                <button
                  type="button"
                  className={`pref-btn ${trainPreference === 'svc' ? 'active' : ''}`}
                  onClick={() => setTrainPreference('svc')}
                  aria-pressed={trainPreference === 'svc'}
                >
                  SVC / Beep Card
                </button>
                <button
                  type="button"
                  className={`pref-btn ${trainPreference === 'sjt' ? 'active' : ''}`}
                  onClick={() => setTrainPreference('sjt')}
                  aria-pressed={trainPreference === 'sjt'}
                >
                  Single Ticket
                </button>
              </div>
            </div>

            {/* Hard ceilings (PR-12 slice 3): optional, validated inline. */}
            <div className="preference-item">
              <span className="preference-title" id="limits-label">Fare & Walk Limits:</span>
              <div className="caps-fields" role="group" aria-labelledby="limits-label">
                <CapField
                  id="max-fare-input"
                  label="Maximum fare"
                  unit="pesos"
                  value={maxFare}
                  max={MAX_FARE_CAP}
                  errorText={`Enter a fare above ₱0 and up to ₱${MAX_FARE_CAP.toLocaleString('en-US')}.`}
                  onChange={setMaxFare}
                />
                <CapField
                  id="max-walk-input"
                  label="Maximum walking distance"
                  unit="km"
                  value={maxWalkDistanceKm}
                  max={MAX_WALK_CAP}
                  errorText={`Enter a distance above 0 and up to ${MAX_WALK_CAP.toLocaleString('en-US')} km.`}
                  onChange={setMaxWalkDistanceKm}
                />
              </div>
            </div>

            {/* Per-mode exclusion (PR-12 slice 9). Pressed = the mode is
                excluded by the user OR the active profile (profile modes are
                disabled and disclosed below); the engine unions both. */}
            <div className="preference-item">
              <span className="preference-title" id="excluded-modes-label">Modes to avoid:</span>
              <div
                className="preference-options-row mode-options-row"
                role="group"
                aria-labelledby="excluded-modes-label"
              >
                {ALL_MODES.map((mode) => {
                  const profileExcluded = profileExcludedModes.includes(mode);
                  const isExcluded = profileExcluded || excludedModes.includes(mode);
                  return (
                    <button
                      key={mode}
                      type="button"
                      className={`pref-btn ${isExcluded ? 'active' : ''}`}
                      aria-pressed={isExcluded}
                      disabled={profileExcluded}
                      title={profileExcluded ? 'Excluded by the active profile' : undefined}
                      onClick={() => toggleExcludedMode(mode)}
                    >
                      {MODE_LABELS[mode]}
                    </button>
                  );
                })}
              </div>
              {profileExcludedModes.length > 0 && (
                <p className="pref-note">
                  Profile "{activeProfile.label}" already excludes{' '}
                  {profileExcludedModes.map((mode) => MODE_LABELS[mode]).join(', ')}.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="discount-toggle-container">
        <label className="discount-toggle-label" htmlFor="discount-toggle">
          <div className="discount-info">
            <GraduationCap size={20} className="discount-icon" />
            <div className="discount-text-wrapper">
              <span className="discount-title">Concessionary Discount</span>
              <span className="discount-subtitle">Students, Seniors & PWDs: 20% off road, 50% off LRT-1</span>
              {/* State is carried by the native checkbox checked state
                  itself; an sr-only on/off span was tried in slice 8 and
                  removed in review (sol-loop R1 S2): it renamed the
                  control on every toggle for no information gain. */}
            </div>
          </div>
          <div className="toggle-switch">
            <input
              type="checkbox"
              id="discount-toggle"
              checked={isDiscounted}
              onChange={(e) => setIsDiscounted(e.target.checked)}
            />
            <span className="toggle-slider"></span>
          </div>
        </label>
        <p className="discount-terms">
          *Applies to traditional jeepneys, modern jeepneys, buses, taxis, and LRT-1 (LRT-2/MRT-3 are already 50% off for everyone; concession does not stack).
        </p>
      </div>

      <button
        type="button"
        className={`pref-btn share-link-btn ${linkCopied ? 'active' : ''}`}
        onClick={handleCopyShareLink}
      >
        {linkCopied ? <Check size={16} /> : <Link2 size={16} />} {linkCopied ? 'Link copied!' : 'Copy share link'}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {copyStatus}
      </span>
    </div>
  );
}

export default memo(RouteSearch);
