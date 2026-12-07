const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  fullyParallel: true,
  reporter: 'html',
  globalSetup: require.resolve('./scripts/global-setup'),
  globalTeardown: require.resolve('./scripts/global-teardown'),
  timeout: 30000,
  workers: process.env.CI ? '100%' : '80%',
  retries: 0,
  use: {
    baseURL: 'http://localhost:8000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    actionTimeout: 15000,
  },

  projects: [
    {
      name: 'chromium',
      // A fake sound output, like on CI (no sound device there). A real but
      // sleeping device (PulseAudio sink "SUSPENDED") stops the audio clock:
      // a recording with sound then gets no data.
      use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--disable-audio-output'] } },
    },
    {
      name: 'firefox',
      // No sound device, like on CI (see above)
      use: { ...devices['Desktop Firefox'], launchOptions: { env: { ...process.env, PULSE_SERVER: 'unix:/nonexistent' } } },
    },
    // TODO: find out why webkit tests take so long
    // {
    //   name: 'webkit',
    //   use: { ...devices['Desktop Safari'] },
    // },
  ],

  webServer: {
    command: 'npx http-server -p 8000 -c-1',
    url: 'http://localhost:8000',
  },
});
