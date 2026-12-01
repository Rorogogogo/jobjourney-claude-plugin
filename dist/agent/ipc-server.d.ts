export declare const DEFAULT_DESKTOP_PORT = 47615;
interface ToolDef {
    name: string;
    parameters: {
        parse(input: unknown): Record<string, unknown>;
    };
    execute(args: Record<string, unknown>, context: unknown): Promise<unknown>;
}
export interface Endpoint {
    port: number;
    token: string;
    pid: number;
    version: string;
}
export interface IpcServerOptions {
    homeDir?: string;
    port?: number;
    /** A session passed the API URL and key it runs with; the newest one wins. */
    onCredentials?: (apiUrl: string, apiKey: string) => void;
    /** Tool registry; tests pass their own. */
    register?: (server: {
        addTool(def: ToolDef): void;
    }) => void;
    /** Run every tool in this process (tests); otherwise browser work goes to a helper. */
    inProcess?: boolean;
}
export type StartResult = {
    status: "listening";
    endpoint: Endpoint;
    close(): Promise<void>;
} | {
    status: "already-running";
    endpoint: Endpoint;
};
export declare function endpointPath(homeDir?: string): string;
export declare function readEndpoint(homeDir?: string): Endpoint | null;
export declare function isServiceHealthy(endpoint: Endpoint): Promise<boolean>;
export declare function startIpcServer(options?: IpcServerOptions): Promise<StartResult>;
export {};
