// R10 feedback regressions reuse the real two-surface replacement harness.
import { run as replacement } from './coaching-replacement.mjs';
export const run = options => replacement({ ...options, feedback: true });
