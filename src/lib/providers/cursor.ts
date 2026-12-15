import {
  getLatestUsage,
  getManualCursor,
  saveLatestUsage,
  saveManualCursor,
  type ManualCursorInput,
} from "@/lib/db/repository";
import { resolveCursorCliAuth } from "@/lib/cursor-cli-auth";
import { PERSONAL_ACCOUNT_LABEL } from "@/lib/personal-account";
import { withAuthReauthNeeded } from "@/lib/providers/auth-prompt";
import { isoNow, parseVersionLine, runCommand, which } from "@/lib/process";
import { fetchPersonalCursorPeriodUsage } from "@/lib/providers/cursor-live";
import type {
  DetectionStatus,
  ProviderUsage,
  UsageLimit,
  UsageProvider,
} from "@/lib/types";

const ADAPTER_METHOD =
  "Cursor CLI (cursor-agent) → GetCurrentPeriodUsage for the personal account";

export class CursorProvider implements UsageProvider {
  id = "cursor" as const;
  name = "Cursor";

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async detect(): Promise<DetectionStatus> {
    const executablePath =
      (await which("cursor-agent")) ?? (await which("agent")) ?? (await which("cursor"));
    const versionResult = executablePath
      ? await runCommand(executablePath, ["--version"], { timeoutMs: 5_000 })
      : undefined;
    const version = versionResult
      ? parseVersionLine(versionResult.stdout || versionResult.stderr)
      : undefined;
    const cli = await resolveCursorCliAuth();
    const manual = getManualCursor();

    return {
      provider: "cursor",
      installed: Boolean(executablePath),
      executablePath,
      version,
      authenticated: cli.ok,
      usageAvailable: cli.ok || Boolean(manual),
      adapterMethod: ADAPTER_METHOD,
      notes: [
        cli.ok
          ? `Cursor CLI signed in as ${cli.auth.email}`
          : `Cursor CLI not authenticated as ${PERSONAL_ACCOUNT_LABEL}`,
        "Personal dashboard uses Cursor CLI only — Work (Cursor) uses IDE team auth",
        manual
          ? "Manual Spending values available as fallback"
          : "No manual Spending values saved",
      ],
    };
  }

  async getUsage(): Promise<ProviderUsage> {
    return getLatestUsage("cursor") ?? usageFromManual() ?? unavailable();
  }

  async refresh(): Promise<ProviderUsage> {
    const executablePath =
      (await which("cursor-agent")) ??
      (await which("agent")) ??
      (await which("cursor"));
    const live = await usageFromPersonalLive({ refreshedAt: isoNow() });
    if (live.ok) {
      return live.usage;
    }
    const manual = usageFromManual({ refreshedAt: isoNow() });
    if (manual) {
      return executablePath ? withAuthReauthNeeded(manual) : manual;
    }
    return executablePath
      ? withAuthReauthNeeded(unavailable())
      : unavailable(
          "Cursor CLI is not configured on this machine. This card can remain unavailable, or install Cursor CLI and sign in to enable it.",
        );
  }

  setManual(input: ManualCursorInput): ProviderUsage {
    saveManualCursor(input);
    const usage = usageFromManual({ refreshedAt: isoNow() });
    if (!usage) {
      return unavailable();
    }
    saveLatestUsage(usage);
    return usage;
  }
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
}

function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}

function centsToUsd(cents: number): number {
  return roundUsd(cents / 100);
}

/** INT32_MAX sentinel from the live API: unlimited on-demand on Premium. */
export const CURSOR_UNLIMITED_LIMIT_CENTS = 2147483647;

export function isCursorOnDemandUnlimited(limitCents: number): boolean {
  return limitCents >= CURSOR_UNLIMITED_LIMIT_CENTS;
}

export function buildCursorOnDemandLimit(options: {
  usedCents: number;
  limitCents: number;
  remainingCents: number;
  resetsAt?: string;
  resetDescription?: string;
}): UsageLimit | undefined {
  const { usedCents, limitCents, remainingCents, resetsAt, resetDescription } =
    options;
  if (limitCents <= 0) {
    return undefined;
  }
  const usedUsd = centsToUsd(usedCents);
  if (isCursorOnDemandUnlimited(limitCents)) {
    return {
      id: "on-demand",
      name: "On-demand",
      usedPercent: 0,
      remainingPercent: 100,
      usedAmount: usedUsd,
      unit: "usd",
      resetsAt,
      resetDescription,
    };
  }
  const usedPercent = clampPercent((usedCents / limitCents) * 100);
  return {
    id: "on-demand",
    name: "On-demand",
    usedPercent,
    remainingPercent: clampPercent(100 - usedPercent),
    usedAmount: usedUsd,
    remainingAmount: centsToUsd(remainingCents),
    limitAmount: centsToUsd(limitCents),
    unit: "usd",
    resetsAt,
    resetDescription,
  };
}

async function usageFromPersonalLive(options?: {
  refreshedAt?: string;
}): Promise<{ ok: true; usage: ProviderUsage } | { ok: false; reason: string }> {
  const result = await fetchPersonalCursorPeriodUsage();
  if (!result.ok) {
    return result;
  }
  const live = result.usage;

  const resetsAt =
    live.billingCycleEndMs > 0
      ? new Date(live.billingCycleEndMs).toISOString()
      : undefined;
  const resetDescription = resetsAt
    ? formatResetFromIso(resetsAt)
    : undefined;

  const cursorUsed = clampPercent(live.autoPercentUsed);
  const apiUsed = clampPercent(live.apiPercentUsed);

  const limits: UsageLimit[] = [
    {
      id: "cursor-models",
      name: "Cursor models",
      usedPercent: cursorUsed,
      remainingPercent: clampPercent(100 - cursorUsed),
      unit: "percentage",
      resetsAt,
      resetDescription,
    },
    {
      id: "api-models",
      name: "API models",
      usedPercent: apiUsed,
      remainingPercent: clampPercent(100 - apiUsed),
      unit: "percentage",
      resetsAt,
      resetDescription,
    },
  ];

  const onDemand = buildCursorOnDemandLimit({
    usedCents: live.onDemand.usedCents,
    limitCents: live.onDemand.limitCents,
    remainingCents: live.onDemand.remainingCents,
    resetsAt,
    resetDescription,
  });
  if (onDemand) {
    limits.push(onDemand);
  }

  return {
    ok: true,
    usage: {
      provider: "cursor",
      displayName: "Cursor",
      plan: live.email ? `${live.planName} · ${live.email}` : live.planName,
      limits,
      available: true,
      lastUpdated: options?.refreshedAt ?? isoNow(),
      source: "local-cli",
      adapterMethod: ADAPTER_METHOD,
    },
  };
}

function usageFromManual(options?: {
  refreshedAt?: string;
}): ProviderUsage | undefined {
  const manual = getManualCursor();
  if (!manual?.resetDate) {
    return undefined;
  }

  if (
    typeof manual.cursorModelsUsedPercent !== "number" &&
    typeof manual.otherModelsUsedPercent !== "number"
  ) {
    return undefined;
  }

  const resetsAt = normalizeResetDate(manual.resetDate);
  const resetDescription = formatResetDescription(manual.resetDate, resetsAt);

  const cursorUsed = clampPercent(manual.cursorModelsUsedPercent ?? 0);
  const otherUsed = clampPercent(manual.otherModelsUsedPercent ?? 0);
  const otherAllowance = Math.max(0, manual.otherModelsAllowanceUsd ?? 20);
  const otherUsedUsd = roundUsd((otherUsed / 100) * otherAllowance);
  const otherRemainingUsd = roundUsd(Math.max(0, otherAllowance - otherUsedUsd));

  const onDemandUsed = Math.max(0, manual.onDemandUsedUsd ?? 0);
  const onDemandLimit = Math.max(0, manual.onDemandLimitUsd ?? 10);
  const onDemandRemaining = roundUsd(Math.max(0, onDemandLimit - onDemandUsed));
  const onDemandUsedPercent =
    onDemandLimit > 0 ? clampPercent((onDemandUsed / onDemandLimit) * 100) : 0;

  return {
    provider: "cursor",
    displayName: "Cursor",
    plan: manual.plan ?? "Pro",
    limits: [
      {
        id: "cursor-models",
        name: "Cursor Models",
        usedPercent: cursorUsed,
        remainingPercent: clampPercent(100 - cursorUsed),
        unit: "percentage",
        resetsAt,
        resetDescription,
      },
      {
        id: "other-models",
        name: "Other Models",
        usedPercent: otherUsed,
        remainingPercent: clampPercent(100 - otherUsed),
        usedAmount: otherUsedUsd,
        remainingAmount: otherRemainingUsd,
        limitAmount: otherAllowance,
        unit: "usd",
        resetsAt,
        resetDescription,
      },
      {
        id: "on-demand",
        name: "On-Demand",
        usedPercent: onDemandUsedPercent,
        remainingPercent: clampPercent(100 - onDemandUsedPercent),
        usedAmount: roundUsd(onDemandUsed),
        remainingAmount: onDemandRemaining,
        limitAmount: roundUsd(onDemandLimit),
        unit: "usd",
        resetsAt,
        resetDescription,
      },
    ],
    available: true,
    lastUpdated: options?.refreshedAt ?? isoNow(),
    source: "manual",
    adapterMethod: ADAPTER_METHOD,
  };
}

function normalizeResetDate(value: string): string | undefined {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return undefined;
  }
  return new Date(parsed).toISOString();
}

function formatResetFromIso(iso: string): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) {
    return iso.slice(0, 10);
  }
  const label = iso.slice(0, 10);
  const days = Math.ceil((target - Date.now()) / (24 * 60 * 60_000));
  if (days > 1) {
    return `${label} (${days} days left)`;
  }
  if (days === 1) {
    return `${label} (1 day left)`;
  }
  if (days === 0) {
    return `${label} (today)`;
  }
  return label;
}

function formatResetDescription(
  raw: string,
  iso: string | undefined,
): string {
  if (!iso) {
    return raw;
  }
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) {
    return raw;
  }
  const days = Math.ceil((target - Date.now()) / (24 * 60 * 60_000));
  if (days > 1) {
    return `${raw} (${days} days left)`;
  }
  if (days === 1) {
    return `${raw} (1 day left)`;
  }
  if (days === 0) {
    return `${raw} (today)`;
  }
  return raw;
}

function unavailable(error?: string): ProviderUsage {
  return {
    provider: "cursor",
    displayName: "Cursor",
    limits: [],
    available: false,
    lastUpdated: isoNow(),
    source: "local-cli",
    adapterMethod: ADAPTER_METHOD,
    error,
  };
}

export const cursorProvider = new CursorProvider();
