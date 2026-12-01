export declare function platformKey(platform?: NodeJS.Platform, arch?: NodeJS.Architecture): string;
export declare function runInstall(argv: string[]): Promise<number>;
/** `npx jobjourney-claude-plugin desktop`: run the desktop service in the foreground. */
export declare function runDesktop(): Promise<void>;
