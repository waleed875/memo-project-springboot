import { defineConfig } from '@playwright/test';
import base from './account-preview.config.mjs';

// Keep the account suite's fixture counts and acceptance contract independent.
export default defineConfig({
  ...base,
  testDir: './correction-preview-tests',
  reporter: [['list'], ['junit', { outputFile: 'correction-results/junit.xml' }]],
  outputDir: 'correction-results/artifacts',
});
