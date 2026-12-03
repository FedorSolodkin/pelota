// HighLevel returns decimal USD amounts as JSON numbers. Reject extra precision
// instead of rounding an unexpected amount into a valid payment.
export function matchesUsdAmount(value, cents) {
 if (!Number.isFinite(value) || !Number.isSafeInteger(cents) || cents <= 0) return false;
 const scaled = value * 100;
 return Math.abs(scaled - cents) < 1e-7;
}
export function isUsd(value) {
 return typeof value === 'string' && value.toUpperCase() === 'USD';
}
