import { configsForGroup, runParitySuite } from './parity-harness';
import fixture from './fixtures/parity/default.json';

const config = configsForGroup('default')[0];
if (config === undefined) {
  throw new Error('Missing default parity config');
}

runParitySuite([{ config, fixture }]);
