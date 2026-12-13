/**
 * Clipboard write helper (PR-13 slices 4+10 extraction).
 *
 * One implementation for every copy action: async Clipboard API first,
 * then the hidden-textarea + execCommand fallback for browsers/contexts
 * where the async API is unavailable or rejected. Returns a boolean and
 * never throws, so callers own the user-facing success/failure copy.
 *
 * @param {string} text
 * @returns {Promise<boolean>} True when a write is believed to have landed.
 */
export async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.className = 'clipboard-textarea';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}
