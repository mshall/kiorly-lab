// Types for the plain-JS premium loader (kept as a .d.ts so the architecture scan, which reads .mts sources, does not meet a declaration file).
declare module "@/lib/premium-loader.mjs" {
  export interface PremiumHandle { setPaused(paused: boolean): void; dispose(): void; set?(key: string, value: unknown): void }
  export function loadPremium(family: string, base?: string): Promise<{ mount(host: HTMLElement, options: Record<string, unknown>): PremiumHandle | null } | null>;
}
