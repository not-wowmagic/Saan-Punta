import { configsForGroup, runParitySuite } from './parity-harness';

// PR-12 slice 11: NEW capped-parity goldens. These files did not exist before
// this PR; the default/profile/farepref fixtures are untouched byte-for-byte.
const fixtureModules = import.meta.glob('./fixtures/parity/caps-*.json', {
  eager: true,
  import: 'default'
});

const entries = configsForGroup('caps').map((config) => {
  const fixture = fixtureModules[`./fixtures/parity/${config.file}`];
  if (fixture === undefined) {
    throw new Error(`Missing parity fixture ${config.file} for config ${config.id}`);
  }
  return { config, fixture };
});

runParitySuite(entries);
