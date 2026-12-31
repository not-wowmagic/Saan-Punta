import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle } from './icons';
import { readStorageValue, writeStorageValue } from '../utils/persistence';

/**
 * @typedef {Object} Props
 * @property {boolean} [isOpenOverride]
 * @property {() => void} [onCloseOverride]
 */

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
export default function DisclaimerModal(props) {
  const { isOpenOverride, onCloseOverride } = props;
  // Derived, not effect-synced: a manual override (banner reopen) wins,
  // otherwise the modal is open until accepted (persisted in storage).
  const [dismissed, setDismissed] = useState(
    // Same truthiness as the old effect: any non-empty stored value
    // counts as accepted (the app only ever writes 'true').
    () => Boolean(readStorageValue('saan_punta_disclaimer_accepted'))
  );
  // Session-only dismissal (PR-11 slice 2): Esc/backdrop close ends the
  // prompt for this session WITHOUT recording consent. Acceptance is
  // still only the explicit "I Understand & Agree" click, so an
  // unaccepted visitor sees the notice again on the next load.
  const [sessionDismissed, setSessionDismissed] = useState(false);
  const isOpen = isOpenOverride !== undefined ? isOpenOverride : !dismissed && !sessionDismissed;

  const dialogRef = useRef(/** @type {HTMLDialogElement | null} */ (null));
  const acceptRef = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const openerRef = useRef(/** @type {Element | null} */ (null));

  // Native modal dialog (PR-11 slice 2): showModal gives the top layer,
  // backdrop, inert background (focus containment), and focus restore on
  // close for free. isOpen changes drive show/close here; Esc arrives as
  // the dialog `cancel` event and is re-routed to session dismissal.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (isOpen && !dialog.open) {
      openerRef.current = document.activeElement;
      dialog.showModal();
      acceptRef.current?.focus();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  const dismissSession = () => {
    setSessionDismissed(true);
    if (onCloseOverride) {
      onCloseOverride();
    }
  };

  const handleAccept = () => {
    writeStorageValue('saan_punta_disclaimer_accepted', 'true');
    setDismissed(true);
    if (onCloseOverride) {
      onCloseOverride();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-overlay"
      aria-labelledby="disclaimer-modal-title"
      aria-describedby="disclaimer-modal-body"
      onCancel={(e) => { e.preventDefault(); dismissSession(); }}
      onClick={(e) => {
        // Backdrop click: target is the dialog element itself (content
        // clicks land on the inner card). Same honest semantics as Esc.
        if (e.target === dialogRef.current) {
          dismissSession();
        }
      }}
      onClose={() => {
        // Native focus restore normally returns focus to the opener;
        // fall back to the recorded opener if focus ended on body while
        // that element is still in the document. First load has no
        // opener element: focus lands at the page top. Deliberate — the
        // a11y review suggested the start field instead, but focusing
        // it opens its combobox over the destination field, so page top
        // is the better resting place (recorded in DECISIONS.md).
        const opener = openerRef.current;
        if (
          opener instanceof HTMLElement &&
          opener !== document.body &&
          document.contains(opener) &&
          (document.activeElement === document.body || document.activeElement === dialogRef.current)
        ) {
          opener.focus();
        }
      }}
    >
      <div className="modal-content glass-card animate-fade-in">
        <div className="modal-header">
          <div className="modal-title-container">
            <AlertTriangle className="warning-icon-svg" size={24} />
            <h2 id="disclaimer-modal-title">Disclaimer & Commuter Notice</h2>
          </div>
        </div>

        <div className="modal-body" id="disclaimer-modal-body">
          <p className="highlight-text">
            Saan Punta is a route finding and fare estimation tool. Please read and agree to the following before planning your commute:
          </p>

          <ul className="disclaimer-list">
            <li>
              <strong>Estimates Only:</strong> All fares shown are estimates. LTFRB road fares are effective <strong>28 September 2026</strong> (regular taxi rates are provisional); rail fares are as of <strong>December 2026</strong> (LRT-2 and MRT-3 have been on the 50% discount since 23 March 2026; LRT-1 rates took effect 2 April 2025).
            </li>
            <li>
              <strong>Variability:</strong> Fares may not reflect actual daily conditions, driver rounding, local negotiations, or future rate adjustments.
            </li>
            <li>
              <strong>Tricycle Modes:</strong> Tricycle fares are LGU-regulated and vary by city/zone; the shared and special/solo rates shown are estimates. Check your commute preferences to select the desired option.
            </li>
            <li>
              <strong>Buses and Trains:</strong> Ordinary vs. air-conditioned bus fares, and Single Journey vs. Stored Value train fares follow your selections. Students, seniors and PWDs get 20% off road fares and 50% off rail fares; the LRT-2/MRT-3 50% concession does not stack with their across-the-board 50% fare.
            </li>
            <li>
              <strong>Motorcycle Taxis (MoveIt / Angkas):</strong> Displayed prices are <strong>rough estimates only</strong>, not an official 2026 rate. The actual fare is the in-app quote.
            </li>
            <li>
              <strong>Manual Curation:</strong> Transit routes and locations are manually curated specifically for the <strong>Valenzuela</strong> and <strong>Caloocan</strong> areas. It does not represent a complete map of all Metro Manila transportation lines.
            </li>
          </ul>
        </div>

        <div className="modal-footer">
          <button ref={acceptRef} className="primary-btn" onClick={handleAccept} id="btn-accept-disclaimer">
            I Understand & Agree
          </button>
        </div>
      </div>
    </dialog>
  );
}
