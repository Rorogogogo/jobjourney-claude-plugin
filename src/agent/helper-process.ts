import { fork } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HelperEvent, HelperRequest } from "./tool-helper.js";

const helperEntry = path.join(path.dirname(fileURLToPath(import.meta.url)), "tool-helper.js");

/** Tools whose work needs Playwright: they run in a helper process (tool-helper.ts). */
export const HELPER_TOOLS = new Set(["discover_jobs", "login_jobsite", "setup_local_scraping"]);

export interface HelperRun {
  result: Promise<string>;
  /** Stops the helper (and any browser it started). */
  cancel(): void;
}

export function runInHelper(request: HelperRequest, onProgress?: (event: HelperEvent) => void): HelperRun {
  const child = fork(helperEntry, [], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  let settled = false;
  const result = new Promise<string>((resolve, reject) => {
    child.on("message", (event: HelperEvent) => {
      if (event.type === "progress") onProgress?.(event);
      else if (event.type === "result") {
        settled = true;
        resolve(event.text);
      } else if (event.type === "error") {
        settled = true;
        reject(new Error(event.message));
      }
    });
    child.on("error", (error) => {
      if (!settled) reject(error);
    });
    child.on("exit", (code, signal) => {
      if (!settled) reject(new Error(`The discovery helper stopped (${signal ?? `exit ${code}`}).`));
    });
    child.send(request);
  });
  return {
    result,
    cancel: () => {
      if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
    },
  };
}
