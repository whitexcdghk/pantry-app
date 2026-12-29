// The browser the tests use: CHROME_PATH if set, otherwise the one from `npx playwright-core install chromium-headless-shell`.
import { chromium } from 'playwright-core';
export const launch = (args = []) => chromium.launch({ args, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
