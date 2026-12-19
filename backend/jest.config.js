const { createDefaultPreset } = require("ts-jest");

const tsJestTransformCfg = createDefaultPreset().transform;

/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/tests/setup-env.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testMatch: ['**/*.test.ts'],
  // Integration tests real Postgres chahte hain (jest.integration.config.js) -
  // unit suite me na chalein. node_modules default pattern bhi rakhna zaroori hai.
  testPathIgnorePatterns: ['/node_modules/', 'tests/integration'],
  // Coverage sirf `npm run test:coverage` par collect hoti hai. Baseline
  // 2026-12-18: statements 48.53 / branches 42.3 / functions 54.3 / lines 48.48
  // (225 suites, 1742 tests). Thresholds baseline se thoda neeche hain taaki
  // regression pakde jayen bina flaky hone ke.
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts'],
  coverageReporters: ['text-summary', 'lcov'],
  coverageThreshold: {
    global: {
      statements: 47,
      branches: 41,
      functions: 53,
      lines: 47,
    },
  },
  verbose: true,
  // forceExit nahi chahiye: 2026-12-18 full suite clean exit (EXIT=0) - koi open handle nahi.
  // 4-core machine: default workers (7-8 on this i7) saturate all cores,
  // run the machine hot and throttle it. 3 keeps dev snappy without cooking it.
  maxWorkers: 3,
  // Recycle a worker once it holds >512MB, so long runs don't balloon to ~1GB/worker.
  workerIdleMemoryLimit: '512MB',
  clearMocks: true,
  resetMocks: true,
  restoreMocks: true,
};