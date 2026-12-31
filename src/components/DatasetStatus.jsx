import React from 'react';
import { AlertTriangle } from './icons';
import {
  DATASET_LOADING_COPY,
  DATASET_GAVE_UP_COPY,
  datasetRetryingCopy,
  datasetLoadAnnouncement
} from '../utils/dataset-status';

/** @typedef {import('../utils/dataset-load-state.js').LoadState} LoadState */

/**
 * The loading / retrying / give-up surfaces, plus the companion map panel.
 *
 * `onRetry` is the manual in-place retry ("Try again"). It runs the caller's
 * mount path, so recovery applies the URL deep link, the persisted
 * preferences, recents, favorites and a pending route signature exactly as a
 * first successful load does - with no navigation, so the address bar and
 * scroll position survive.
 *
 * @param {Object} props
 * @param {LoadState} props.state
 * @param {() => void} props.onRetry
 * @param {() => void} props.onReload
 * @returns {import('react').JSX.Element}
 */
export default function DatasetStatus({ state, onRetry, onReload }) {
  const { phase, offline } = state;
  const gaveUp = phase === 'gave-up';
  const copy =
    phase === 'retrying'
      ? datasetRetryingCopy({ offline })
      : gaveUp
        ? DATASET_GAVE_UP_COPY
        : DATASET_LOADING_COPY;

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" id="dataset-status-live">
        {datasetLoadAnnouncement({ phase, offline })}
      </div>

      <section className="sidebar-panel">
        <div
          className="status-placeholder glass-card animate-fade-in"
          role={gaveUp ? 'alert' : undefined}
          data-dataset-phase={phase}
        >
          {gaveUp ? (
            <AlertTriangle size={32} className="placeholder-icon text-error" />
          ) : (
            <span className="status-spinner" aria-hidden="true" />
          )}
          <h3>{copy.heading}</h3>
          <p>{copy.detail}</p>
          {gaveUp && (
            <div className="status-actions">
              <button type="button" className="primary-btn" onClick={onRetry}>
                {DATASET_GAVE_UP_COPY.retryLabel}
              </button>
              {/* The pre-PR-16 affordance stays: a hard reload is still the
                  right answer when the app shell itself is suspect. */}
              <button type="button" className="reload-link-btn" onClick={onReload}>
                {DATASET_GAVE_UP_COPY.reloadLabel}
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="map-panel">
        <div className="status-placeholder status-placeholder--fill glass-card animate-fade-in">
          <h3>{gaveUp ? 'Map unavailable' : 'Loading Map...'}</h3>
        </div>
      </section>
    </>
  );
}
