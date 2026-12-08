import { defineConfig } from '@playwright/test';
import base from './account-preview.config.mjs';

// Run after legacy preview acceptance, with candidate transfer schema enabled.
export default defineConfig({
  ...base,
  testDir: './transfer-preview-tests',
  reporter: [['list'], ['junit', { outputFile: 'transfer-results/junit.xml' }]],
  outputDir: 'transfer-results/artifacts',
});
