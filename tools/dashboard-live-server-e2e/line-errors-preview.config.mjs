import { defineConfig } from '@playwright/test';
import base from './account-preview.config.mjs';

// Keep the account suite's fixture counts and acceptance contract independent.
export default defineConfig({
  ...base,
  testDir: './line-errors-preview-tests',
  reporter: [['list'], ['junit', { outputFile: 'line-errors-results/junit.xml' }]],
  outputDir: 'line-errors-results/artifacts',
});
