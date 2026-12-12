/**
 * Silent-safe logger: warns in dev, silent in production.
 * Never pass secrets or PII through this logger.
 */

/** @type {{ warn: (...args: unknown[]) => void }} */
export const logger = {
  warn: (...args) => {
    if (import.meta.env.DEV) {
      console.warn(...args);
    }
  },
};
