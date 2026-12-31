import React, { memo, useEffect, useRef, useState } from 'react';
import { ArrowRight, Info, AlertTriangle, Lightbulb, Bus, Copy, Check } from './icons';
import { MODE_ICONS, MODE_LABELS } from '../utils/constants';
import { capLimitMessage, ALL_MODES_EXCLUDED_MESSAGE, ALL_MODES_EXCLUDED_TITLE } from '../utils/empty-state';
import { formatItinerary } from '../utils/itinerary';
import { copyTextToClipboard } from '../utils/clipboard';

/**
 * @typedef {Object} Props
 * @property {import('../utils/types.js').RouteResult[]} routes
 * @property {number} selectedRouteIndex
 * @property {(index: number) => void} setSelectedRouteIndex
 * @property {Record<string, import('../utils/types.js').TransitNode>} nodesById
 * @property {string} startNode
 * @property {string} destinationNode
 * @property {number} [maxFare]
 * @property {number} [maxWalkDistanceKm]
 * @property {() => void} onClearCaps
 * @property {boolean} allModesExcluded
 * @property {boolean} capsAreCause
 * @property {() => void} onClearExcludedModes
 * @property {boolean} [isDiscounted]
 * @property {string} [profileLabel]
 */

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
function RouteList(props) {
  const {
    routes,
    selectedRouteIndex,
    setSelectedRouteIndex,
    nodesById,
    startNode,
    destinationNode,
    maxFare,
    maxWalkDistanceKm,
    onClearCaps,
    allModesExcluded,
    capsAreCause,
    onClearExcludedModes,
    isDiscounted = false,
    profileLabel
  } = props;

  // Itinerary copy (PR-13 slice 4): the payload is the pure formatter's
  // text, never DOM markup or a URL. The polite region lives at container
  // level so it stays mounted across selection changes, and the button
  // reports its own outcome visibly for sighted users. The copied state is
  // keyed by the route OBJECT it describes: recomputing routes (discount,
  // profile, caps) creates new objects, so a changed itinerary cannot keep
  // the previous itinerary's "copied" badge.
  const [copyState, setCopyState] = useState({
    route: /** @type {import('../utils/types.js').RouteResult | null} */ (null),
    copied: false
  });
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const copyTimer = useRef(/** @type {number | null} */ (null));
  const selectedRoute = routes[selectedRouteIndex] ?? null;
  const copiedForSelected = copyState.route !== null && copyState.route === selectedRoute && copyState.copied;
  const announcementForSelected = copyState.route === selectedRoute ? copyAnnouncement : '';
  useEffect(
    () => () => {
      if (copyTimer.current !== null) {
        clearTimeout(copyTimer.current);
      }
    },
    []
  );

  /**
   * @param {import('../utils/types.js').RouteResult} route
   */
  const handleCopyItinerary = async (route) => {
    const text = formatItinerary({
      route,
      nodesById,
      startNode,
      destinationNode,
      isDiscounted,
      profileLabel
    });
    const copied = await copyTextToClipboard(text);
    setCopyState({ route, copied });
    setCopyAnnouncement(
      copied
        ? 'Itinerary copied to clipboard'
        : 'Copy failed. The itinerary could not be copied automatically.'
    );
    if (copyTimer.current !== null) {
      clearTimeout(copyTimer.current);
    }
    copyTimer.current = window.setTimeout(() => {
      setCopyState({ route: null, copied: false });
      setCopyAnnouncement('');
    }, 2500);
  };

  /** @param {string} id @returns {string} */
  const getNodeName = (id) => {
    const node = nodesById[id];
    return node ? node.name : id;
  };

  // Radio-group keyboard pattern (PR-11 slice 1): roving tabindex on the
  // selected card, arrows move focus AND selection (wrap, Home/End),
  // Enter/Space select the focused card. Focus moves to the card node
  // directly; React reuses the same DOM node across the selection render.
  /** @type {import('react').RefObject<Array<HTMLDivElement | null>>} */
  const cardRefs = useRef([]);

  /**
   * @param {import('react').KeyboardEvent<HTMLDivElement>} e
   * @param {number} rIdx
   */
  const handleCardKeyDown = (e, rIdx) => {
    const last = routes.length - 1;
    /** @type {number | null} */
    let next = null;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        next = rIdx === last ? 0 : rIdx + 1;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        next = rIdx === 0 ? last : rIdx - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      case 'Enter':
      case ' ':
        setSelectedRouteIndex(rIdx);
        e.preventDefault();
        return;
      default:
        return;
    }
    e.preventDefault();
    setSelectedRouteIndex(next);
    cardRefs.current[next]?.focus();
  };

  // Empty-state actions unmount themselves when they succeed. Reset the flag
  // on every outcome: focus the first restored route when routes exist, or
  // the replacement empty-state card when they do not (never <body>, never a
  // stale flag stealing focus on a later unrelated search).
  const restoreFocusRef = useRef(false);
  const statusRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  useEffect(() => {
    if (!restoreFocusRef.current) {
      return;
    }
    restoreFocusRef.current = false;
    if (routes.length > 0) {
      cardRefs.current[0]?.focus();
    } else {
      statusRef.current?.focus();
    }
  }, [routes.length, allModesExcluded, capsAreCause, maxFare, maxWalkDistanceKm]);

  if (!startNode || !destinationNode) {
    return (
      <div className="status-placeholder glass-card animate-fade-in" ref={statusRef} tabIndex={-1}>
        <Info size={32} className="placeholder-icon text-muted" />
        <h3>Select Locations</h3>
        <p>Choose a starting point and destination above to see available public transit and commute route options.</p>
      </div>
    );
  }

  if (startNode === destinationNode) {
    return (
      <div className="status-placeholder glass-card animate-fade-in" ref={statusRef} tabIndex={-1}>
        <AlertTriangle size={32} className="placeholder-icon text-warning" />
        <h3>Same Location</h3>
        <p>Starting point and destination cannot be the same. Please select different locations to route.</p>
      </div>
    );
  }

  if (routes.length === 0) {
    if (allModesExcluded) {
      return (
        <div className="status-placeholder glass-card animate-fade-in" ref={statusRef} tabIndex={-1}>
          <AlertTriangle size={32} className="placeholder-icon text-warning" />
          <h3>{ALL_MODES_EXCLUDED_TITLE}</h3>
          <p>{ALL_MODES_EXCLUDED_MESSAGE}</p>
          <button type="button" className="primary-btn mt-2" onClick={() => { restoreFocusRef.current = true; onClearExcludedModes(); }}>
            Re-enable all modes
          </button>
        </div>
      );
    }
    const capMessage = capsAreCause ? capLimitMessage({ maxFare, maxWalkDistanceKm }) : null;
    if (capMessage !== null) {
      return (
        <div className="status-placeholder glass-card animate-fade-in" ref={statusRef} tabIndex={-1}>
          <AlertTriangle size={32} className="placeholder-icon text-warning" />
          <h3>No Routes Within Limits</h3>
          <p>{capMessage}</p>
          <button type="button" className="primary-btn mt-2" onClick={() => { restoreFocusRef.current = true; onClearCaps(); }}>
            Clear limits
          </button>
        </div>
      );
    }
    return (
      <div className="status-placeholder glass-card animate-fade-in" ref={statusRef} tabIndex={-1}>
        <AlertTriangle size={32} className="placeholder-icon text-error" />
        <h3>No Routes Found</h3>
        <p>
          No transit routes found between these locations. Consider taking a direct taxi or motorcycle ride-hailing service.
        </p>
        <p className="text-xs text-muted mt-2">
          Note: Saan Punta routes are currently curated for Valenzuela, Caloocan, Bulacan, Manila, and Quezon City.
        </p>
      </div>
    );
  }

  return (
    <div className="routes-list-container" id="routes-results-list">
      <h3 className="section-title-sm">
        Available Route Options ({routes.length})
      </h3>
      <div className="sr-only" role="status" aria-live="polite">
        {announcementForSelected}
      </div>
      
      <div className="routes-cards-stack" role="radiogroup" aria-label="Route options">
        {/* PR-20: each radio is named from the collapsed summary + mode
            strip (aria-labelledby) rather than all its content, which made
            the selected card's name include the expanded guide and button. */}
        {routes.map((route, rIdx) => {
          const isSelected = selectedRouteIndex === rIdx;
          
          return (
            <div
              key={rIdx}
              className={`route-card glass-card ${isSelected ? 'active-route-card' : ''} animate-fade-in`}
              onClick={() => {
                setSelectedRouteIndex(rIdx);
                cardRefs.current[rIdx]?.focus();
              }}
              style={{ animationDelay: `${rIdx * 0.05}s` }}
            >
              {/* PR-20: the radio wraps only the selectable option (summary
                  + mode strip) and is named from those two blocks via
                  aria-labelledby, so its name stays concise and the expanded
                  guide and Copy itinerary button are siblings - no focusable
                  control is nested inside role=radio. */}
              <div
                ref={(el) => { cardRefs.current[rIdx] = el; }}
                className="route-card-radio"
                role="radio"
                aria-checked={isSelected}
                aria-posinset={rIdx + 1}
                aria-setsize={routes.length}
                aria-labelledby={`route-summary-${rIdx} route-modes-${rIdx}`}
                tabIndex={isSelected ? 0 : -1}
                onKeyDown={(e) => handleCardKeyDown(e, rIdx)}
              >
                {/* Card Summary Header */}
                <div className="route-card-header" id={`route-summary-${rIdx}`}>
                  <div className="route-fare-cost">
                    <span className="fare-label">Estimated Fare</span>
                    <span className="fare-value">{route.fareText}</span>
                  </div>
                  
                  <div className="route-stats">
                    <span className="stat-badge">
                      {route.totalDistance.toFixed(1)} km
                    </span>
                    <span className="stat-badge">
                      {route.transferCount === 0 ? 'Direct' : `${route.transferCount} transfer${route.transferCount > 1 ? 's' : ''}`}
                    </span>
                    {route.totalWalkDistance >= 0.05 && (
                      <span className="stat-badge">
                        Walk {route.totalWalkDistance.toFixed(1)} km
                      </span>
                    )}
                    {/* Collapsed ETA sums the displayed (ceiled) per-leg ETAs so both views always agree; totalEtaMinutes stays the raw data-layer value. */}
                    <span className="stat-badge">
                      ~{route.legs.reduce((sum, step) => sum + Math.ceil(step.etaMinutes), 0)} min
                    </span>
                  </div>
                </div>

                {/* Mode Badges Strip */}
                <div className="mode-strip" id={`route-modes-${rIdx}`}>
                  {route.legs.map((step, sIdx) => {
                    const Icon = MODE_ICONS[step.leg.mode] || Bus;
                    return (
                      <React.Fragment key={sIdx}>
                        {sIdx > 0 && <ArrowRight size={14} className="strip-arrow" />}
                        <span className={`mode-badge mode-${step.leg.mode}`}>
                          <Icon size={12} />
                          <span className="badge-text">
                            {step.leg.mode === 'jeepney' 
                              ? (step.leg.fare_type === 'modern' ? 'E-Jeep' : 'Jeep') 
                              : step.leg.mode === 'moto_taxi' ? 'MC Taxi' : MODE_LABELS[step.leg.mode]}
                          </span>
                        </span>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>

              {/* Expanded Card Details */}
              {isSelected && (
                <div className="route-expanded-details animate-slide-down">
                  <div className="divider"></div>
                  <h4 className="detail-title">Step-by-step Commute Guide:</h4>
                  
                  <div className="step-timeline">
                    {route.legs.map((step, sIdx) => {
                      const Icon = MODE_ICONS[step.leg.mode] || Bus;
                      const isMotoTaxi = step.leg.mode === 'moto_taxi';
                      const isTaxi = step.leg.mode === 'taxi';
                      const hasNotes = !!step.leg.notes;

                      return (
                        <div key={sIdx} className="timeline-step">
                          <div className="step-marker-container">
                            <div className={`step-icon-bg mode-${step.leg.mode}`}>
                              <Icon size={16} />
                            </div>
                            {sIdx < route.legs.length - 1 && <div className="step-connector"></div>}
                          </div>

                          <div className="step-info-card">
                            <div className="step-header-row">
                              <span className="step-mode-title">
                                {MODE_LABELS[step.leg.mode]}
                                {step.leg.route_name && ` (${step.leg.route_name})`}
                              </span>
                              <span className="step-fare">
                                {step.fareDetails.text}
                              </span>
                            </div>

                            <div className="step-routing">
                              <span className="step-node-name">{getNodeName(step.fromNode)}</span>
                              <ArrowRight size={12} className="routing-arrow" />
                              <span className="step-node-name">{getNodeName(step.toNode)}</span>
                            </div>

                            <div className="step-meta">
                              <span className="meta-item">{step.distance.toFixed(1)} km</span>
                              <span className="meta-item">~{Math.ceil(step.etaMinutes)} min</span>
                              {step.leg.fare_type && (
                                <span className="meta-item fare-type-badge">
                                  {step.leg.fare_type} rate
                                </span>
                              )}
                            </div>

                            {/* Regulated taxi label */}
                            {isTaxi && (
                              <div className="mode-warning-text warning-taxi">
                                <AlertTriangle size={12} className="warning-inline-icon" />
                                Taxi: ₱65 flagdown + ₱13.50/km formula (provisional, excludes ₱2/min travel time); taxi rates are regulated but variable by traffic conditions.
                              </div>
                            )}

                            {/* Moto taxi disclaimer requirement */}
                            {isMotoTaxi && (
                              <div className="mode-warning-text warning-mototaxi" id={`warning-mototaxi-${sIdx}`}>
                                <AlertTriangle size={12} className="warning-inline-icon" />
                                Motorcycle Taxi: rough estimate only, not an official 2026 rate (2020 pilot matrix + up to 1.5x surge). Actual fare is the in-app quote.
                              </div>
                            )}

                            {hasNotes && (
                              <div className="step-description">
                                <Lightbulb size={12} className="warning-inline-icon icon-warning-color" />
                                {step.leg.notes}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {isSelected && (
                <button
                  type="button"
                  className="pref-btn itinerary-copy-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyItinerary(route);
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  {copiedForSelected ? <Check size={16} /> : <Copy size={16} />}{' '}
                  {copiedForSelected ? 'Itinerary copied!' : 'Copy itinerary'}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default memo(RouteList);
