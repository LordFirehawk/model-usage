export type CopilotSkuUsage = {
  sku: string;
  unitType: string;
  pricePerUnit: number;
  grossQuantity: number;
  discountQuantity: number;
  netQuantity: number;
  grossAmountUsd: number;
  discountAmountUsd: number;
  netAmountUsd: number;
};

export type CopilotDailyCredits = {
  /** UTC day, `YYYY-MM-DD`. */
  date: string;
  credits: number;
  grossUsd: number;
  netUsd: number;
};

export type CopilotCreditSource = {
  /** Repository name, or "" for usage GitHub does not attribute to a repo (IDE, CLI, chat). */
  repository: string;
  credits: number;
  grossUsd: number;
};

export type CopilotMonthTotal = {
  /** `YYYY-MM`. */
  month: string;
  label: string;
  credits: number;
  netUsd: number;
};

export type CopilotWorkSnapshot = {
  scannedAt: string;
  org: string;
  viewer: {
    login: string;
    seat: {
      planType: string;
      assignedAt: string;
      lastActivityAt: string | null;
      lastActivityEditor: string | null;
    } | null;
  };
  period: {
    /** `YYYY-MM`, UTC. GitHub bills Copilot per calendar month. */
    month: string;
    label: string;
    start: string;
    end: string;
    daysElapsed: number;
    daysInMonth: number;
  };
  seats: {
    planType: string;
    total: number;
    activeThisCycle: number;
    inactiveThisCycle: number;
    pendingCancellation: number;
  };
  /** AI credits across every Copilot credit SKU (chat, agents, code review, cloud agent). */
  credits: {
    used: number;
    included: number;
    billed: number;
    pricePerCreditUsd: number;
  };
  spend: {
    seatsUsd: number;
    creditsValueUsd: number;
    creditsBilledUsd: number;
    grossUsd: number;
    discountUsd: number;
    netUsd: number;
    /** Straight-line month-end estimate of `netUsd`. See `projectMonthNet`. */
    projectedNetUsd: number;
  };
  skus: CopilotSkuUsage[];
  daily: CopilotDailyCredits[];
  sources: CopilotCreditSource[];
  history: CopilotMonthTotal[];
  source: string;
  note: string;
};
