/**
 * Account selection is configurable so this project can be shared publicly
 * without embedding an operator's identity.
 *
 * Set AI_USAGE_PERSONAL_EMAIL for strict account matching. When it is unset,
 * accounts are treated as personal unless they match one of the optional
 * comma-separated AI_USAGE_WORK_EMAIL_MARKERS values.
 */
export function normalizeEmail(email: string | undefined): string | undefined {
  const trimmed = email?.trim().toLowerCase();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export const PERSONAL_EMAIL = normalizeEmail(process.env.AI_USAGE_PERSONAL_EMAIL);
export const PERSONAL_ACCOUNT_LABEL = PERSONAL_EMAIL ?? "your personal account";

const WORK_EMAIL_MARKERS = (process.env.AI_USAGE_WORK_EMAIL_MARKERS ?? "")
  .split(",")
  .map((marker) => marker.trim().toLowerCase())
  .filter((marker) => marker.length > 0);

export function isPersonalEmail(email: string | undefined): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  if (PERSONAL_EMAIL) {
    return normalized === PERSONAL_EMAIL;
  }
  return !WORK_EMAIL_MARKERS.some((marker) => normalized.includes(marker));
}

export function isWorkEmail(email: string | undefined): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  return WORK_EMAIL_MARKERS.some((marker) => normalized.includes(marker));
}
