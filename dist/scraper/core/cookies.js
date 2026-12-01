import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { getJobJourneyPaths } from "../../config/paths.js";
// Kept apart from browser.ts so checking for a saved login does not load Playwright.
const COOKIE_DIR = "cookies";
export function getCookiePath(site) {
    const paths = getJobJourneyPaths();
    const cookieDir = path.join(paths.dataDir, COOKIE_DIR);
    mkdirSync(cookieDir, { recursive: true });
    return path.join(cookieDir, `${site}.json`);
}
export function hasCookies(site) {
    return existsSync(getCookiePath(site));
}
