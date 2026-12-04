export function inlineScriptHashes(html: string): string[];
export function cspFor(html: string, env?: Record<string, string | undefined>): string;
export function withCsp(html: string, env?: Record<string, string | undefined>): string;
export function cspProblems(html: string, selfOrigin?: string): string[];
