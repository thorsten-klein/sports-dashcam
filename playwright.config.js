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
    {
      name: 'webkit', // Safari
      // WebKit for Linux has no MediaRecorder and gives no phone frames. (Safari has both.)
      grepInvert: /@records/,
      use: {
        ...devices['Desktop Safari'],
        // Both make the tests about twice as fast:
        deviceScaleFactor: 1, // the preset has 2: 4 times the pixels
        launchOptions: { env: { ...process.env, WEBKIT_SKIA_ENABLE_CPU_RENDERING: '1' } }, // no slow emulated GPU
      },
    },
  ],

  webServer: {
    command: 'npx http-server -p 8000 -c-1',
    url: 'http://localhost:8000',
  },
});
