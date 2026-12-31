import React from 'react';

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
  return (
    <footer className="disclaimer-footer" id="disclaimer-footer">
      <span className="disclaimer-text">
        Fares are estimates. LTFRB road fares effective 28 September 2026; rail fares as of December 2026. MoveIt/Angkas fares are rough estimates.
      </span>
      <button 
        type="button"
        className="disclaimer-link" 
        onClick={onOpenModal}
        id="btn-reopen-disclaimer"
        aria-label="View full disclaimer details"
      >
        View Details
      </button>
    </footer>
  );
}
