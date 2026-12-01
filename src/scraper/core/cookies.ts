import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { getJobJourneyPaths } from "../../config/paths.js";

// Kept apart from browser.ts so checking for a saved login does not load Playwright.

const COOKIE_DIR = "cookies";

export function getCookiePath(site: string): string {
  const paths = getJobJourneyPaths();
  const cookieDir = path.join(paths.dataDir, COOKIE_DIR);
  mkdirSync(cookieDir, { recursive: true });
  return path.join(cookieDir, `${site}.json`);
}

export function hasCookies(site: string): boolean {
  return existsSync(getCookiePath(site));
}
