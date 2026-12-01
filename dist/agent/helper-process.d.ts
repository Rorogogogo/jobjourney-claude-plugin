import type { HelperEvent, HelperRequest } from "./tool-helper.js";
/** Tools whose work needs Playwright: they run in a helper process (tool-helper.ts). */
export declare const HELPER_TOOLS: Set<string>;
export interface HelperRun {
    result: Promise<string>;
    /** Stops the helper (and any browser it started). */
    cancel(): void;
}
export declare function runInHelper(request: HelperRequest, onProgress?: (event: HelperEvent) => void): HelperRun;
