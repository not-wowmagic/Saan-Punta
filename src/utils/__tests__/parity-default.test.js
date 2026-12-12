import { configsForGroup, runParitySuite } from './parity-harness.js';
import fixture from './fixtures/parity/default.json';

runParitySuite([{ config: configsForGroup('default')[0], fixture }]);
