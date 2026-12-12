import { configsForGroup, runParitySuite } from './parity-harness.js';

const fixtureModules = import.meta.glob('./fixtures/parity/profile-*.json', {
  eager: true,
  import: 'default'
});

const entries = configsForGroup('profiles').map((config) => {
  const fixture = fixtureModules[`./fixtures/parity/${config.file}`];
  if (fixture === undefined) {
    throw new Error(`Missing parity fixture ${config.file} for config ${config.id}`);
  }
  return { config, fixture };
});

runParitySuite(entries);
