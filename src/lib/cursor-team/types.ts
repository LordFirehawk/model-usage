export type CursorTeamMember = {
  id: number;
  name: string;
  email: string;
  role: string;
  billingTier: string;
};

export type CursorTeamModelUsage = {
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  apiCostCents: number;
  tier?: number;
};

export type CursorTeamUserUsage = {
  userId: number;
  name: string;
  email: string;
  role: string;
  billingTier: string;
  events: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  apiCostCents: number;
  onDemandCostCents: number;
  includedCalls: number;
  includedLimit: number;
  autoPercentUsed: number;
  apiPercentUsed: number;
  includedRemainingPercent: number;
  apiRemainingPercent: number;
};

export type CursorTeamDailyMetric = {
  date: string;
  activeUsers: number;
  linesAdded: number;
  linesDeleted: number;
  acceptedLinesAdded: number;
  agentRequests: number;
  totalTabsAccepted: number;
  topModels: Array<{ name: string; count: number }>;
};

export type CursorTeamSnapshot = {
  scannedAt: string;
  teamId: number;
  teamName: string;
  viewer: {
    userId: number;
    email: string;
    name: string;
    isTeamAdmin: boolean;
  };
  period: {
    start: string;
    end: string;
    label: string;
  };
  planUsage: {
    totalSpendCents: number;
    includedSpendCents: number;
    bonusSpendCents: number;
    limitCents: number;
    autoPercentUsed: number;
    apiPercentUsed: number;
    totalPercentUsed: number;
    displayMessage?: string;
  };
  spendLimit: {
    totalSpendCents: number;
    pooledLimitCents: number;
    pooledUsedCents: number;
    pooledRemainingCents: number;
    individualUsedCents: number;
    limitType: string;
  };
  hardLimitUsd: number | null;
  members: CursorTeamMember[];
  models: CursorTeamModelUsage[];
  users: CursorTeamUserUsage[];
  analytics: {
    periodStart?: string;
    periodEnd?: string;
    totalApplyLines: number;
    teamAverageApplyLines: number;
    totalTabsAccepted: number;
    teamAverageTabsAccepted: number;
    viewerApplyLinesRank: number | null;
    viewerTabsAcceptedRank: number | null;
    daily: CursorTeamDailyMetric[];
  };
  totals: {
    eventsScanned: number;
    apiCostCents: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
  source: string;
  note: string;
  eventsComplete: boolean;
};
