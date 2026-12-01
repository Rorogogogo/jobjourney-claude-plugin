import type { runDiscovery as RunDiscovery } from "../discovery/core/run-discovery.js";
declare const runDiscovery: typeof RunDiscovery;
interface AgentSchedulerDeps {
    runDiscovery?: typeof runDiscovery;
    /** Run scheduled discovery in this process instead of a helper (tests). */
    inProcess?: boolean;
}
export declare class AgentScheduler {
    private tasks;
    private dbPath?;
    private readonly runDiscoveryImpl;
    private readonly inProcess;
    constructor(dbPath?: string, deps?: AgentSchedulerDeps);
    private readonly discoveryLogger;
    reconcile(): void;
    /** A scheduled run, in a helper process so the agent never loads the browser. */
    private runScheduledJob;
    runScheduledJobInProcess(id: number, keyword: string, location: string, source: string, _runMode: string, sources: string | null, pages?: number | null): Promise<void>;
    runScheduledJobForTest(id: number, keyword: string, location: string, source: string, runMode: string, sources: string | null, pages?: number | null): Promise<void>;
    stop(): void;
    get activeCount(): number;
}
export {};
