import { defineConfig } from '@playwright/test';
import base from './account-preview.config.mjs';
export default defineConfig({
  ...base,
  testDir: './pdf-preview-tests',
  // PDF.js renders in a canvas, even without Chromium's native PDF viewer.
  reporter: [['list'], ['junit', { outputFile: 'pdf-results/junit.xml' }]],
  outputDir: 'pdf-results/artifacts',
});
