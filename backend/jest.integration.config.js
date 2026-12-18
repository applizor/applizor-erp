const fs = require('fs');
const path = require('path');
const { createDefaultPreset } = require('ts-jest');

const tsJestTransformCfg = createDefaultPreset().transform;

// Integration tests real Postgres par chalte hain. `scripts/test-db-setup.sh`
// (npm run test:db:setup) test database migrate kar deta hai; yahan sirf
// connection URL set hota hai taaki jest workers usi DB se connect karein.
// Password source: POSTGRES_PASSWORD env, warna backend/.env ki DATABASE_URL —
// kabhi print nahi hota.
const readPostgresPassword = () => {
  if (process.env.POSTGRES_PASSWORD) return process.env.POSTGRES_PASSWORD;
  try {
    const envFile = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    const match = envFile.match(/^DATABASE_URL=.*:\/\/[^:]+:([^@]+)@/m);
    return match ? match[1] : undefined;
  } catch {
    return undefined;
  }
};

if (process.env.INTEGRATION_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DATABASE_URL;
} else {
  const password = readPostgresPassword();
  if (!password) {
    throw new Error(
      'Integration DB password nahi mila: POSTGRES_PASSWORD set karo ya backend/.env me DATABASE_URL do.'
    );
  }
  const user = process.env.POSTGRES_USER || 'applizor';
  const host = process.env.POSTGRES_HOST || 'localhost';
  const port = process.env.POSTGRES_PORT || '5432';
  const db = process.env.TEST_DB || 'applizor_erp_test';
  process.env.DATABASE_URL =
    `postgresql://${user}:${encodeURIComponent(password)}@${host}:${port}/${db}?schema=public`;
}

/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/tests/setup-env.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testMatch: ['<rootDir>/tests/integration/**/*.test.ts'],
  // Ek hi DB share hoti hai: parallel workers nahi.
  maxWorkers: 1,
  testTimeout: 30000,
  verbose: true,
  clearMocks: true,
  resetMocks: true,
  restoreMocks: true,
};
