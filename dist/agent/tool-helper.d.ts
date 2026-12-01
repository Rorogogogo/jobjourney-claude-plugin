export type HelperRequest = {
    op: "tool";
    name: string;
    args: Record<string, unknown>;
} | {
    op: "schedule";
    id: number;
    keyword: string;
    location: string;
    source: string;
    runMode: string;
    sources: string | null;
    pages?: number | null;
};
export type HelperEvent = {
    type: "progress";
    progress: number;
    total?: number;
    message?: string;
} | {
    type: "result";
    text: string;
} | {
    type: "error";
    message: string;
};
