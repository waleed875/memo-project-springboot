import { defineConfig } from '@playwright/test';
import base from './account-preview.config.mjs';
export default defineConfig({
  ...base,
  testDir: './pdf-preview-tests',
  // Full Chromium's new headless mode includes the native PDF viewer;
  // chromium-headless-shell automatically downloads PDF navigations.
  // Retain the no-download assertion; do not change application security.
  projects: base.projects.map(project => ({
    ...project,
    use: { ...project.use, channel: 'chromium' },
  })),
  reporter: [['list'], ['junit', { outputFile: 'pdf-results/junit.xml' }]],
  outputDir: 'pdf-results/artifacts',
});
