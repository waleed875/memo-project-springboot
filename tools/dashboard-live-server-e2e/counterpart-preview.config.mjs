import { defineConfig } from '@playwright/test';
import base from './account-preview.config.mjs';
export default defineConfig({
  ...base,
  testDir: './counterpart-preview-tests',
  reporter: [['list'], ['junit', { outputFile: 'counterpart-results/junit.xml' }]],
  outputDir: 'counterpart-results/artifacts',
});
