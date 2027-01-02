import { defineConfig } from 'vitest/config';

/**
 * What Stryker runs against each mutant: the suites that exercise src in
 * process. No network patches, no build checks, no spawned CLI. Properties run
 * at a lower count with a fixed seed so every mutant faces the same inputs.
 */
export default defineConfig({
  test: {
    include: [
      'test/address.test.ts',
      'test/adversarial.test.ts',
      'test/blind.test.ts',
      'test/carried.test.ts',
      'test/cli.test.ts',
      'test/consumer-regressions.test.ts',
      'test/corpus.test.ts',
      'test/cues.test.ts',
      'test/derived-amounts.test.ts',
      'test/detect.test.ts',
      'test/documents.test.ts',
      'test/hosts.test.ts',
      'test/identities.test.ts',
      'test/keep.test.ts',
      'test/known.test.ts',
      'test/language.test.ts',
      'test/limits.test.ts',
      'test/multi-text.test.ts',
      'test/pairlog.test.ts',
      'test/paranoid.test.ts',
      'test/plan.test.ts',
      'test/pools.test.ts',
      'test/properties/*.test.ts',
      'test/receipt.test.ts',
      'test/redaction-regressions.test.ts',
      'test/replace.test.ts',
      'test/roundtrip.test.ts',
      'test/safety.test.ts',
      'test/surrogates.test.ts',
      'test/technical.test.ts',
      'test/unresolvable.test.ts',
    ],
    testTimeout: 120_000,
    // Instrumentation distorts the consumer suite's CPU ratios. The ordinary gate measures them.
    env: { MUTATION: '1', BLIND_SKIP_PERF: '1', NUM_RUNS: '60', SEED: '20261008' },
  },
});
