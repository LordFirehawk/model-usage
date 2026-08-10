import {
  resolveCursorCliAuth,
  postCursorDashboardWithToken,
} from "@/lib/cursor-cli-auth";
import { PERSONAL_EMAIL } from "@/lib/personal-account";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export type CursorPeriodUsageLive = {
  email?: string;
  planName: string;
  billingCycleStartMs: number;
  billingCycleEndMs: number;
  autoPercentUsed: number;
  apiPercentUsed: number;
  totalPercentUsed: number;
  includedSpendCents: number;
  includedLimitCents: number;
  bonusSpendCents: number;
  displayMessage?: string;
  onDemand: {
    usedCents: number;
    limitCents: number;
    remainingCents: number;
    limitType: string;
    individualUsedCents: number;
  };
};

/**
 * Live personal Cursor Spending from Cursor CLI auth (personal account).
 * Never uses Cursor IDE / work-team team sessions.
 */
export async function fetchPersonalCursorPeriodUsage(): Promise<
  | { ok: true; usage: CursorPeriodUsageLive }
  | { ok: false; reason: string }
> {
  const auth = await resolveCursorCliAuth();
  if (!auth.ok) {
    return auth;
  }

  const token = auth.auth.accessToken;
  const [period, planInfo] = await Promise.all([
    postCursorDashboardWithToken(token, "GetCurrentPeriodUsage"),
    postCursorDashboardWithToken(token, "GetPlanInfo"),
  ]);

  if (!period) {
    return {
      ok: false,
      reason: `Cursor CLI session expired or invalid (${auth.auth.email}). Reauthenticate as ${PERSONAL_EMAIL}.`,
    };
  }

  const plan = asRecord(period.planUsage) ?? {};
  const spend = asRecord(period.spendLimitUsage) ?? {};
  const planMeta = asRecord(planInfo?.planInfo) ?? {};
  const planName = asString(planMeta.planName) || "Pro";
  const limitType = asString(spend.limitType) || "user";

  if (
    planName.toLowerCase().includes("team") ||
    planName.toLowerCase().includes("business") ||
    limitType.toLowerCase() === "team"
  ) {
    return {
      ok: false,
      reason:
        "Refusing team Spending on the personal Cursor card. Use Work (Cursor) for team usage.",
    };
  }

  const individualLimit = asNumber(spend.individualLimit);
  const individualUsed = asNumber(spend.individualUsed);
  const individualRemaining = asNumber(spend.individualRemaining);
  const pooledLimit = asNumber(spend.pooledLimit);
  const pooledUsed = asNumber(spend.pooledUsed);
  const pooledRemaining = asNumber(spend.pooledRemaining);

  let onDemandUsed = individualLimit > 0 ? individualUsed : pooledUsed;
  let onDemandLimit = individualLimit > 0 ? individualLimit : pooledLimit;
  let onDemandRemaining =
    individualLimit > 0
      ? individualRemaining > 0
        ? individualRemaining
        : Math.max(0, individualLimit - individualUsed)
      : pooledRemaining > 0
        ? pooledRemaining
        : Math.max(0, pooledLimit - pooledUsed);

  if (onDemandLimit <= 0) {
    const hard = await postCursorDashboardWithToken(token, "GetHardLimit");
    const hardUsd = asNumber(hard?.hardLimit);
    if (hardUsd > 0) {
      onDemandLimit = Math.round(hardUsd * 100);
      onDemandUsed = individualUsed > 0 ? individualUsed : pooledUsed;
      onDemandRemaining = Math.max(0, onDemandLimit - onDemandUsed);
    }
  }

  return {
    ok: true,
    usage: {
      email: auth.auth.email,
      planName,
      billingCycleStartMs: asNumber(period.billingCycleStart),
      billingCycleEndMs: asNumber(period.billingCycleEnd),
      autoPercentUsed: asNumber(plan.autoPercentUsed),
      apiPercentUsed: asNumber(plan.apiPercentUsed),
      totalPercentUsed: asNumber(plan.totalPercentUsed),
      includedSpendCents: asNumber(plan.includedSpend),
      includedLimitCents: asNumber(plan.limit),
      bonusSpendCents: asNumber(plan.bonusSpend),
      displayMessage: asString(period.displayMessage) || undefined,
      onDemand: {
        usedCents: onDemandUsed,
        limitCents: onDemandLimit,
        remainingCents: onDemandRemaining,
        limitType,
        individualUsedCents: individualUsed,
      },
    },
  };
}
