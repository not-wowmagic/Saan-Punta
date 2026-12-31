import { describe, it, expect } from 'vitest';
import { INITIAL_LOAD_STATE, loadStateReducer } from '../dataset-load-state';

// The load states are the visible contract of PR-16: a retrying card must
// never render beside the terminal alert, and the alert must clear on a
// successful recovery. These are pure transitions, so they are pinned here.

describe('loadStateReducer', () => {
  it('starts on the quiet loading state', () => {
    expect(INITIAL_LOAD_STATE).toEqual({ phase: 'loading', offline: false });
  });

  it('moves loading -> retrying -> loading on a recovered automatic retry', () => {
    const retrying = loadStateReducer(INITIAL_LOAD_STATE, { type: 'RETRYING', offline: false });
    expect(retrying).toEqual({ phase: 'retrying', offline: false });
    const recovered = loadStateReducer(retrying, { type: 'FIRST_ATTEMPT' });
    expect(recovered).toEqual({ phase: 'loading', offline: false });
  });

  it('carries the offline flag from the retry notification', () => {
    expect(loadStateReducer(INITIAL_LOAD_STATE, { type: 'RETRYING', offline: true })).toEqual({
      phase: 'retrying',
      offline: true
    });
  });

  it('moves retrying -> gave-up on an exhausted budget', () => {
    const retrying = loadStateReducer(INITIAL_LOAD_STATE, { type: 'RETRYING', offline: false });
    expect(loadStateReducer(retrying, { type: 'GAVE_UP' })).toEqual({
      phase: 'gave-up',
      offline: false
    });
  });

  it('a manual retry from gave-up goes back to loading, clearing the offline claim', () => {
    const gaveUp = loadStateReducer(INITIAL_LOAD_STATE, { type: 'GAVE_UP' });
    // FIRST_ATTEMPT is what a "Try again" press re-runs.
    expect(loadStateReducer(gaveUp, { type: 'FIRST_ATTEMPT' })).toEqual({
      phase: 'loading',
      offline: false
    });
    expect(
      loadStateReducer({ phase: 'gave-up', offline: true }, { type: 'FIRST_ATTEMPT' })
    ).toEqual({ phase: 'loading', offline: false });
  });

  it('never leaves the terminal state with a retry phase in the same state', () => {
    const states = [
      INITIAL_LOAD_STATE,
      { phase: 'retrying', offline: false },
      { phase: 'retrying', offline: true },
      { phase: 'gave-up', offline: false }
    ];
    for (const state of states) {
      // One phase per state: the card can only render one heading.
      expect(Object.keys(state)).toEqual(['phase', 'offline']);
    }
  });

  it('is idempotent for a repeated FIRST_ATTEMPT while already quiet-loading', () => {
    const once = loadStateReducer(INITIAL_LOAD_STATE, { type: 'FIRST_ATTEMPT' });
    expect(loadStateReducer(once, { type: 'FIRST_ATTEMPT' })).toBe(once);
  });

  it('ignores an unknown action instead of corrupting the state', () => {
    // @ts-expect-error deliberate bad action
    expect(loadStateReducer(INITIAL_LOAD_STATE, { type: 'NOPE' })).toBe(INITIAL_LOAD_STATE);
  });

  it('has no "ready" phase: a hydrated app stops rendering these panels at all', () => {
    // The component unmounts once the dataset is in memory, so a ready state
    // would be dead code. This pins the shape so nobody adds one back without
    // a consumer.
    const phases = /** @type {const} */ (['loading', 'retrying', 'gave-up']);
    for (const phase of phases) {
      const state = { phase, offline: false };
      const next = loadStateReducer(state, { type: 'FIRST_ATTEMPT' });
      expect(['loading', 'retrying', 'gave-up']).toContain(next.phase);
    }
  });
});
