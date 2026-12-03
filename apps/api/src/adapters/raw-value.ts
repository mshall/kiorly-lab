/** A result value with its unit ("7 mmol/L", "5.2 x10^9/L"). The number must start a token and the unit end one, so an opaque id that happens to contain
 * "5x10" or "3mmol" (cuids are lower-case letters and digits) is not mistaken for a value (it made a critical alert fail with a 500, 4 Dec 2026). */
export const RAW_VALUE = /(^|[^0-9a-z])\d+(\.\d+)?\s?(mmol|mg\/dl|g\/dl|x10)(?![a-z0-9])/i;
