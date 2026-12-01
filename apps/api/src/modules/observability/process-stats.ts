import { requestStats } from "@kiorex/engines";

/** The one process-local request statistics instance (ADR-085). The class, percentiles and SLO maths are @kiorex/engines requestStats; Lab only owns the instance. */
export const apiStats = new requestStats.ApiStats();
