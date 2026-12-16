export interface PremiumHandle { setPaused(paused: boolean): void; dispose(): void; set?(key: string, value: unknown): void }
export function loadPremium(family: string, base?: string): Promise<{ mount(host: HTMLElement, options: Record<string, unknown>): PremiumHandle | null } | null>;
