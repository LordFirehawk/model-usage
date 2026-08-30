import { NextResponse } from "next/server";
import { execFileSync } from "node:child_process";
import { detectAllProviders } from "@/lib/providers";
import { getAllLatestUsage } from "@/lib/db/repository";
import {
  CLI_GROUPS,
  COMPANIES,
  type AgentModel,
  type CliId,
  type CompanyId,
} from "@/lib/agents/data";
import type { ProviderId } from "@/lib/types";

/** Usage/detection providers backing each CLI group. `mesh` has no adapter. */
const PROVIDER_BY_CLI: Record<CliId, ProviderId | undefined> = {
  antigravity: "antigravity",
  "claude-code": "claude",
  "cursor-cli": "cursor",
  codex: "codex",
  mesh: undefined,
};

export const dynamic = "force-dynamic";

function fetchLivePiModelsOnly(): Map<string, AgentModel[]> {
  const map = new Map<string, AgentModel[]>();
  try {
    const stdout = execFileSync("pi", ["--list-models"], {
      encoding: "utf8",
      timeout: 10_000,
    });
    const lines = stdout.split("\n").map((l) => l.trim()).filter(Boolean);

    for (const line of lines) {
      if (line.startsWith("provider") || line.startsWith("---")) continue;
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;

      const [providerRaw, modelRaw, contextRaw, maxOutRaw, thinkingRaw, imagesRaw] = parts;
      const provider = providerRaw.toLowerCase();
      const model = modelRaw.toLowerCase();

      let cliId: CliId = "antigravity";
      let companyId: CompanyId = "anthropic";

      if (provider === "anthropic") {
        cliId = "claude-code";
        companyId = "anthropic";
      } else if (provider === "cursor") {
        cliId = "cursor-cli";
        if (model.includes("claude")) companyId = "anthropic";
        else if (
          model.includes("gpt") ||
          model.includes("o3") ||
          model.includes("o1") ||
          model.includes("glm") ||
          model.includes("kimi")
        )
          companyId = "openai";
        else if (model.includes("grok")) companyId = "xai";
        else if (model.includes("gemini")) companyId = "google";
        else companyId = "cursor";
      } else if (provider === "openai-codex" || provider.includes("codex")) {
        cliId = "codex";
        companyId = "openai";
      } else if (provider === "mesh" || provider.includes("local")) {
        cliId = "mesh";
        companyId = "openai";
      } else if (provider === "antigravity" || provider.includes("google")) {
        cliId = "antigravity";
        if (model.includes("gemini")) companyId = "google";
        else if (model.includes("claude")) companyId = "anthropic";
        else companyId = "openai";
      }

      const formattedName = formatModelTitle(modelRaw);
      const isNewGen =
        model.includes("5") ||
        model.includes("4-6") ||
        model.includes("3.6") ||
        model.includes("fable") ||
        model.includes("fabel");

      const isPrimary =
        model === "claude-sonnet-5" ||
        model === "claude-opus-5" ||
        model === "claude-fable-5" ||
        model === "gemini-3.6-flash" ||
        model === "gpt-5.5" ||
        model === "gpt-5.6-sol" ||
        model === "composer-2.5";

      const capabilities: string[] = [];
      if (thinkingRaw === "yes") capabilities.push("Extended Thinking");
      if (imagesRaw === "yes") capabilities.push("Multimodal Vision");
      if (model.includes("composer")) capabilities.push("Full Repo Editing");
      if (model.includes("flash")) capabilities.push("Low Latency");
      if (model.includes("opus") || model.includes("pro")) capabilities.push("Deep Reasoning");
      if (capabilities.length === 0) capabilities.push("Agentic Coding", "Refactoring");

      const agentModel: AgentModel = {
        id: `pi-${provider}-${modelRaw}`,
        name: formattedName,
        version: model.includes("5") ? "v5.0" : model.includes("4") ? "v4.6" : "v3.6",
        companyId,
        companyName: provider === "mesh" ? "Local / Open Source" : (COMPANIES[companyId]?.name ?? companyId),
        cliId,
        cliName:
          cliId === "claude-code"
            ? "Claude Code CLI"
            : cliId === "cursor-cli"
              ? "Cursor CLI & Agent"
              : cliId === "codex"
                ? "OpenAI / Codex CLI"
                : cliId === "mesh"
                  ? "Local & Mesh CLI"
                  : "Antigravity CLI",
        cliCommand:
          cliId === "claude-code"
            ? "claude"
            : cliId === "cursor-cli"
              ? "cursor"
              : cliId === "codex"
                ? "codex"
                : cliId === "mesh"
                  ? "mesh"
                  : "agy",
        contextWindow: contextRaw ? `${contextRaw} context` : "200k context",
        maxOutput: maxOutRaw ? `${maxOutRaw} max output` : "64k max output",
        capabilities,
        description: getCleanModelDescription(modelRaw, provider),
        tierStatus:
          cliId === "claude-code"
            ? "Active OAuth / Plan Usage"
            : cliId === "cursor-cli"
              ? "Team Fast / API"
              : cliId === "mesh"
                ? "Local Hardware"
                : "Active Quota",
        isPrimary,
        isNewGen,
      };

      const existing = map.get(cliId) ?? [];
      if (!existing.some((e) => e.name === agentModel.name)) {
        existing.push(agentModel);
      }
      map.set(cliId, existing);
    }
  } catch {
    // Error executing pi --list-models
  }

  // Sort each CLI group's models: Primary/V5 first, then alphabetical
  for (const models of map.values()) {
    models.sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      if (a.isNewGen !== b.isNewGen) return a.isNewGen ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  return map;
}

function getCleanModelDescription(model: string, provider: string): string {
  const m = model.toLowerCase();
  if (m.includes("fable") || m.includes("fabel")) {
    return "Anthropic 5.0 Fabel model for high-expressivity design, UI/UX architecture, and creative code synthesis.";
  }
  if (m.includes("opus-5") || m.includes("opus 5")) {
    return "Anthropic flagship 5.0 Opus model for deep codebase analysis, complex system design, and architectural refactoring.";
  }
  if (m.includes("sonnet-5") || m.includes("sonnet 5")) {
    return "Anthropic flagship 5.0 Sonnet model with state-of-the-art agentic coding and extended thinking.";
  }
  if (m.includes("gemini-3.6")) {
    return "Google DeepMind ultra-fast 3.6 Flash model for live terminal pair programming and low-latency edits.";
  }
  if (m.includes("composer")) {
    return "Cursor custom multi-file agentic engine designed for full repository streaming edits.";
  }
  if (m.includes("gpt-5")) {
    return "OpenAI flagship 5th generation omni engine for deep reasoning and multimodal code synthesis.";
  }
  if (m.includes("qwen") || provider === "mesh") {
    return "Local open-source GGUF mesh model running directly on local device hardware.";
  }
  return `${formatModelTitle(model)} agentic model accessible via ${provider}.`;
}

function formatModelTitle(raw: string): string {
  let clean = raw.replace(/-/g, " ");
  clean = clean.replace(/\bclaude\b/i, "Claude");
  clean = clean.replace(/\bsonnet\b/i, "Sonnet");
  clean = clean.replace(/\bopus\b/i, "Opus");
  clean = clean.replace(/\bhaiku\b/i, "Haiku");
  clean = clean.replace(/\bfable\b/i, "Fabel");
  clean = clean.replace(/\bfabel 5\b/i, "Fabel 5");
  clean = clean.replace(/\bgemini\b/i, "Gemini");
  clean = clean.replace(/\bgpt\b/i, "GPT");
  clean = clean.replace(/\bgrok\b/i, "Grok");
  clean = clean.replace(/\bcomposer\b/i, "Composer");

  return clean.replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function GET(): Promise<NextResponse> {
  try {
    const detections = await detectAllProviders();
    const latestUsages = getAllLatestUsage();
    const liveModelsMap = fetchLivePiModelsOnly();

    const detectionMap = new Map(detections.map((d) => [d.provider, d]));
    const usageMap = new Map(latestUsages.map((u) => [u.provider, u]));

    const enrichedCliGroups = CLI_GROUPS.map((group) => {
      const providerId = PROVIDER_BY_CLI[group.id];

      const detection = providerId ? detectionMap.get(providerId) : undefined;
      const usage = providerId ? usageMap.get(providerId) : undefined;
      const liveOnlyModels = liveModelsMap.get(group.id) ?? [];

      return {
        ...group,
        models: liveOnlyModels,
        liveDetection: detection
          ? {
              installed: detection.installed,
              executablePath: detection.executablePath,
              version: detection.version,
              usageAvailable: detection.usageAvailable,
              adapterMethod: detection.adapterMethod,
              notes: detection.notes,
              lastError: detection.lastError,
            }
          : undefined,
        liveLimits: usage?.limits ?? [],
        lastUpdated: usage?.lastUpdated,
      };
    }).filter((group) => group.models.length > 0);

    return NextResponse.json({
      companies: COMPANIES,
      cliGroups: enrichedCliGroups,
      piCommandHelp: "pi --list-models",
      totalModels: [...liveModelsMap.values()].reduce((acc, m) => acc + m.length, 0),
      scannedAt: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to detect live CLI agents",
      },
      { status: 500 },
    );
  }
}
