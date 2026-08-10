export type CompanyId = "google" | "anthropic" | "openai" | "cursor" | "xai";

export type CliId =
  | "antigravity"
  | "claude-code"
  | "cursor-cli"
  | "codex"
  | "mesh";

export type AgentModel = {
  id: string;
  name: string;
  version: string;
  companyId: CompanyId;
  companyName: string;
  cliId: CliId;
  cliName: string;
  cliCommand: string;
  contextWindow: string;
  maxOutput?: string;
  capabilities: string[];
  description: string;
  tierStatus: string;
  isPrimary?: boolean;
  isNewGen?: boolean;
};

export type CliGroup = {
  id: CliId;
  name: string;
  command: string;
  adapterMethod: string;
  description: string;
  howAccessed: string;
  status: "active" | "connected" | "configured";
  models: AgentModel[];
};

export const COMPANIES: Record<
  CompanyId,
  {
    name: string;
    shortName: string;
    badgeClass: string;
    borderClass: string;
    glowClass: string;
    iconBg: string;
  }
> = {
  google: {
    name: "Google DeepMind",
    shortName: "Google",
    badgeClass: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
    borderClass: "border-emerald-500/30 hover:border-emerald-500/60",
    glowClass: "shadow-[0_0_20px_rgba(16,185,129,0.12)]",
    iconBg: "bg-emerald-500/15 text-emerald-300",
  },
  anthropic: {
    name: "Anthropic",
    shortName: "Anthropic",
    badgeClass: "bg-amber-500/10 text-amber-400 border-amber-500/20",
    borderClass: "border-amber-500/30 hover:border-amber-500/60",
    glowClass: "shadow-[0_0_20px_rgba(245,158,11,0.12)]",
    iconBg: "bg-amber-500/15 text-amber-300",
  },
  openai: {
    name: "OpenAI",
    shortName: "OpenAI",
    badgeClass: "bg-sky-500/10 text-sky-400 border-sky-500/20",
    borderClass: "border-sky-500/30 hover:border-sky-500/60",
    glowClass: "shadow-[0_0_20px_rgba(56,189,248,0.12)]",
    iconBg: "bg-sky-500/15 text-sky-300",
  },
  cursor: {
    name: "Cursor (Anysphere)",
    shortName: "Cursor",
    badgeClass: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
    borderClass: "border-indigo-500/30 hover:border-indigo-500/60",
    glowClass: "shadow-[0_0_20px_rgba(99,102,241,0.12)]",
    iconBg: "bg-indigo-500/15 text-indigo-300",
  },
  xai: {
    name: "xAI",
    shortName: "xAI",
    badgeClass: "bg-purple-500/10 text-purple-400 border-purple-500/20",
    borderClass: "border-purple-500/30 hover:border-purple-500/60",
    glowClass: "shadow-[0_0_20px_rgba(168,85,247,0.12)]",
    iconBg: "bg-purple-500/15 text-purple-300",
  },
};

export const CLI_GROUPS: CliGroup[] = [
  {
    id: "antigravity",
    name: "Antigravity CLI",
    command: "agy",
    adapterMethod:
      "Antigravity local LanguageServer RPC + status-line quota JSON",
    description:
      "Google DeepMind agentic pair-programming CLI for code editing, long-context analysis, and multi-model orchestration.",
    howAccessed:
      "Queries the local running `language_server` process via HTTPS Connect-RPC on local ports, combined with `settings.json` statusline hooks.",
    status: "active",
    models: [],
  },
  {
    id: "claude-code",
    name: "Claude Code CLI",
    command: "claude",
    adapterMethod: "OAuth Credentials (`~/.claude/.credentials.json`) + Session API",
    description:
      "Anthropic official terminal assistant for repository exploration, automated git workflows, and shell execution.",
    howAccessed:
      "Reads session OAuth access tokens from `~/.claude/.credentials.json` and queries Anthropic's session limits API.",
    status: "active",
    models: [],
  },
  {
    id: "cursor-cli",
    name: "Cursor CLI & Agent",
    command: "cursor",
    adapterMethod:
      "Cursor Session SQLite State (`state.vscdb`) + DashboardService RPC (`GetTeamSpend`)",
    description:
      "AI-first IDE and background agent platform with fast apply-lines, multi-file composer, and background tools.",
    howAccessed:
      "Extracts session access tokens from Cursor's `state.vscdb` SQLite database and calls Cursor DashboardService RPC endpoints.",
    status: "connected",
    models: [],
  },
  {
    id: "codex",
    name: "OpenAI / Codex CLI",
    command: "codex",
    adapterMethod: "Codex CLI Rate-Limit File Parsing (`~/.codex/ratelimits.json`)",
    description:
      "Direct OpenAI CLI and API integration for o-series deep reasoning and flagship GPT models.",
    howAccessed:
      "Parses local ratelimit cache state from `~/.codex/ratelimits.json` and direct OpenAI API headers.",
    status: "configured",
    models: [],
  },
  {
    id: "mesh",
    name: "Local & Mesh Models",
    command: "mesh",
    adapterMethod: "Local GGUF / Ollama / Mesh Node Execution",
    description:
      "Local open-source GGUF, Ollama, and Mesh network models running directly on local device hardware.",
    howAccessed:
      "Discovered and routed via PI's local mesh runner and local GGUF/Ollama process bindings.",
    status: "active",
    models: [],
  },
];
