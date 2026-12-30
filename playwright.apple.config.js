const {defineConfig, devices} = require('@playwright/test');

// WebKit device emulation. Also exercise release builds on physical iOS devices.
module.exports = defineConfig({
  testDir: 'tests',
  testMatch: '**/apple.spec.js',
  timeout: 120000,
  use: {
    browserName: 'webkit',
    baseURL: 'https://alhuda-test.invalid',
    locale: 'ar-SA',
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
  },
  projects: ['iPhone 13', 'iPad (gen 7)'].map(name => ({name, use: devices[name]})),
});
