import React, { useState, useRef, useEffect } from 'react';
import { X } from './icons';
import { readStorageValue, writeStorageValue } from '../utils/persistence';

/** localStorage key for the dismissed footer footnote (raw helper, PR-18). */
const DISMISSED_KEY = 'saan_punta_disclaimer_footer_dismissed';

/**
 * @typedef {Object} Props
 * @property {() => void} onOpenModal
 */

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
export default function DisclaimerBanner(props) {
  const { onOpenModal } = props;
  // Any non-empty stored value counts as dismissed (the app only writes
  // 'true'); reads are failure-proof via the shared persistence helper.
  const [dismissed, setDismissed] = useState(() => Boolean(readStorageValue(DISMISSED_KEY)));
  const reopenRef = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const moveFocusRef = useRef(false);

  // After an in-session dismissal the X unmounts; move focus to the
  // remaining View Details control so keyboard users keep their place.
  // A reload-restored dismissed footer never steals focus.
  useEffect(() => {
    if (dismissed && moveFocusRef.current) {
      moveFocusRef.current = false;
      reopenRef.current?.focus();
    }
  }, [dismissed]);

  const handleDismiss = () => {
    // Best-effort persist (quota/private-mode errors are silent in the
    // helper); the footnote still hides for this session either way.
    writeStorageValue(DISMISSED_KEY, 'true');
    moveFocusRef.current = true;
    setDismissed(true);
  };

  return (
    <footer className="disclaimer-footer" id="disclaimer-footer">
      {!dismissed && (
        <>
          <span className="disclaimer-text">
            Fares are estimates. Road fares LTFRB 28 Sep 2026; rail as of Dec 2026.
          </span>
          <button
            type="button"
            className="disclaimer-dismiss"
            onClick={handleDismiss}
            id="btn-dismiss-disclaimer"
            aria-label="Dismiss fare disclaimer"
          >
            <X size={16} />
          </button>
        </>
      )}
      <button
        type="button"
        ref={reopenRef}
        className="disclaimer-link"
        onClick={onOpenModal}
        id="btn-reopen-disclaimer"
        aria-label={dismissed ? 'Fare info and disclaimer details' : 'View Details about fares and disclaimer'}
      >
        {dismissed ? 'Fare info' : 'View Details'}
      </button>
    </footer>
  );
}
