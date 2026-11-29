import type { ResultStatus } from "../generated/prisma/client";

/** Statuses of a result row that is no longer the current result of its order item / analyte (superseded, rerun, or recorded in error). */
export const INACTIVE_RESULT_STATUSES: ResultStatus[] = ["CORRECTED", "REJECTED", "ENTERED_IN_ERROR"];
export const isInactiveResult = (s: ResultStatus) => INACTIVE_RESULT_STATUSES.includes(s);
