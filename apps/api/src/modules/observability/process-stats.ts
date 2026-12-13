import { requestStats } from "@kiorly/engines";

/** The one process-local request statistics instance (ADR-085). The class, percentiles and SLO maths are @kiorly/engines requestStats; Lab only owns the instance. */
export const apiStats = new requestStats.ApiStats();
