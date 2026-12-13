import React, { useState, useRef, useMemo, useCallback, memo } from 'react';
import { ArrowUpDown, GraduationCap, Settings, ChevronDown, ChevronUp, Link2, Check } from './icons';
import { PROFILE_LIST } from '../utils/profiles';
import { buildShareUrl } from '../utils/route-url';
import SearchableDropdown from './SearchableDropdown';

/**
 * @typedef {Object} Props
 * @property {import('../utils/types.js').TransitNode[]} nodes
 * @property {string} startNode
 * @property {import('react').Dispatch<import('react').SetStateAction<string>>} setStartNode
 * @property {string} destinationNode
 * @property {import('react').Dispatch<import('react').SetStateAction<string>>} setDestinationNode
 * @property {boolean} isDiscounted
 * @property {import('react').Dispatch<import('react').SetStateAction<boolean>>} setIsDiscounted
 * @property {'shared'|'special'} tricycleMode
 * @property {import('react').Dispatch<import('react').SetStateAction<'shared'|'special'>>} setTricycleMode
 * @property {'aircon'|'ordinary'} busPreference
 * @property {import('react').Dispatch<import('react').SetStateAction<'aircon'|'ordinary'>>} setBusPreference
 * @property {'svc'|'sjt'} trainPreference
 * @property {import('react').Dispatch<import('react').SetStateAction<'svc'|'sjt'>>} setTrainPreference
 * @property {import('../utils/types.js').RoutingProfileId} profileId
 * @property {import('react').Dispatch<import('react').SetStateAction<import('../utils/types.js').RoutingProfileId>>} setProfileId
 * @property {import('../utils/persistence.js').RecentSearchEntry[]} [recentSearches]
 * @property {(entry: import('../utils/persistence.js').RecentSearchEntry) => void} [onSelectRecent]
 */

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
    recentSearches = [],
    onSelectRecent
  } = props;
  const [isPreferencesOpen, setIsPreferencesOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const copiedTimer = useRef(/** @type {number | null} */ (null));

  const handleCopyShareLink = async () => {
    const url = buildShareUrl(`${window.location.origin}${window.location.pathname}`, {
      startNode,
      destinationNode,
      profileId,
      isDiscounted
    });
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      // Fallback for browsers/contexts without the async clipboard API.
      try {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }
    setLinkCopied(copied);
    if (copiedTimer.current) {
      clearTimeout(copiedTimer.current);
    }
    copiedTimer.current = setTimeout(() => setLinkCopied(false), 2500);
  };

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

  return (
    <div className="search-container glass-card animate-fade-in" id="route-search-panel">
      <div className="search-header">
        <h2 className="section-title">Plan Your Commute</h2>
        <p className="section-subtitle">Search locations in Valenzuela & Caloocan</p>
      </div>

      <div className="search-inputs">
        <div className="input-group">
          <label htmlFor="start-node-select" className="input-label">
            Starting Point
          </label>
          <SearchableDropdown
            id="start-node-select"
            options={dropdownOptions}
            value={startNode}
            onChange={setStartNode}
            placeholder="Search starting location..."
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
          <label htmlFor="dest-node-select" className="input-label">
            Destination
          </label>
          <SearchableDropdown
            id="dest-node-select"
            options={dropdownOptions}
            value={destinationNode}
            onChange={setDestinationNode}
            placeholder="Search destination..."
          />
        </div>
      </div>

      {recentSearches.length > 0 && (
        <div id="recent-searches" style={{ marginTop: '0.75rem' }}>
          <span className="input-label">Recent searches</span>
          <div
            className="recent-searches-row"
            style={{
              display: 'flex',
              gap: '0.5rem',
              overflowX: 'auto',
              paddingBottom: '0.25rem',
              marginTop: '0.25rem'
            }}
          >
            {recentSearches.map((entry) => (
              <button
                key={`${entry.from}->${entry.to}`}
                type="button"
                className="pref-btn recent-search-chip"
                onClick={() => onSelectRecent?.(entry)}
                aria-label={`Re-run search from ${recentName(entry.from)} to ${recentName(entry.to)}`}
                title={`${recentName(entry.from)} to ${recentName(entry.to)}`}
                style={{
                  minHeight: '44px',
                  maxWidth: '85%',
                  flex: '0 0 auto',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {recentName(entry.from)} → {recentName(entry.to)}
              </button>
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

            {/* Tricycle preference */}
            <div className="preference-item">
              <span className="preference-title">Tricycle Fare Mode:</span>
              <div className="preference-options-row">
                <button
                  type="button"
                  className={`pref-btn ${tricycleMode === 'shared' ? 'active' : ''}`}
                  onClick={() => setTricycleMode('shared')}
                >
                  Shared (Regular)
                </button>
                <button
                  type="button"
                  className={`pref-btn ${tricycleMode === 'special' ? 'active' : ''}`}
                  onClick={() => setTricycleMode('special')}
                >
                  Special (Solo)
                </button>
              </div>
            </div>

            {/* Bus preference */}
            <div className="preference-item">
              <span className="preference-title">Bus Class:</span>
              <div className="preference-options-row">
                <button
                  type="button"
                  className={`pref-btn ${busPreference === 'aircon' ? 'active' : ''}`}
                  onClick={() => setBusPreference('aircon')}
                >
                  Aircon Bus
                </button>
                <button
                  type="button"
                  className={`pref-btn ${busPreference === 'ordinary' ? 'active' : ''}`}
                  onClick={() => setBusPreference('ordinary')}
                >
                  Ordinary Bus
                </button>
              </div>
            </div>

            {/* Train preference */}
            <div className="preference-item">
              <span className="preference-title">Train Ticket Type:</span>
              <div className="preference-options-row">
                <button
                  type="button"
                  className={`pref-btn ${trainPreference === 'svc' ? 'active' : ''}`}
                  onClick={() => setTrainPreference('svc')}
                >
                  SVC / Beep Card
                </button>
                <button
                  type="button"
                  className={`pref-btn ${trainPreference === 'sjt' ? 'active' : ''}`}
                  onClick={() => setTrainPreference('sjt')}
                >
                  Single Ticket
                </button>
              </div>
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
              <span className="discount-subtitle">20% off for Students, Seniors & PWDs</span>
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
          *Applies to traditional jeepneys, modern jeepneys, buses, and trains.
        </p>
      </div>

      <button
        type="button"
        className={`pref-btn ${linkCopied ? 'active' : ''}`}
        onClick={handleCopyShareLink}
        aria-label="Copy shareable route link"
        aria-live="polite"
        style={{ width: '100%', marginTop: '0.75rem' }}
      >
        {linkCopied ? <Check size={16} /> : <Link2 size={16} />} {linkCopied ? 'Link copied!' : 'Copy share link'}
      </button>
    </div>
  );
}

export default memo(RouteSearch);
