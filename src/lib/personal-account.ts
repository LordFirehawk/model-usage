/** Personal AI Capacity trackers all target this Gmail account (CLIs). */
export const PERSONAL_EMAIL = "personal-account";

const WORK_EMAIL_MARKERS = ["@work-team.com", "work-team"] as const;

export function normalizeEmail(email: string | undefined): string | undefined {
  const trimmed = email?.trim().toLowerCase();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function isPersonalEmail(email: string | undefined): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  if (normalized === PERSONAL_EMAIL.toLowerCase()) {
    return true;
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
