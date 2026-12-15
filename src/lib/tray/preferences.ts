import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { ProviderIdSchema, type ProviderId } from "@/lib/types";
import {
  TrayPreferencesSchema,
  type TrayPreferences,
} from "@/lib/tray/types";

const DEFAULT_PREFERENCES: TrayPreferences = {
  mode: "system",
  provider: "codex",
  quotaWindow: "five-hour",
};

export function trayPreferencesPath(): string {
  const dataDir = process.env.MODEL_USAGE_DATA_DIR?.trim();
  return join(dataDir || join(process.cwd(), "data"), "tray-preferences.json");
}

export function readTrayPreferences(path = trayPreferencesPath()): TrayPreferences {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (parsed && typeof parsed === "object" && "menuBarPins" in parsed && Array.isArray(parsed.menuBarPins)) {
      const retired = new Set(["personal:muse", "personal:qwen", "personal:antigravity-argon"]);
      const pins = parsed.menuBarPins.filter((pin) => !retired.has(pin));
      parsed.menuBarPins = pins.length > 0 ? pins : undefined;
    }
    const result = TrayPreferencesSchema.safeParse(parsed);
    return result.success ? result.data : { ...DEFAULT_PREFERENCES };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function writeTrayPreferences(
  input: unknown,
  path = trayPreferencesPath(),
): TrayPreferences {
  const preferences = TrayPreferencesSchema.parse(input);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(preferences, null, 2)}\n`, "utf8");
  try {
    renameSync(temporary, path);
  } catch (error) {
    // Windows cannot always replace an existing destination with rename(2).
    if (process.platform !== "win32" || !existsSync(path)) throw error;
    rmSync(path, { force: true });
    renameSync(temporary, path);
  }
  return preferences;
}

export function resolveTrayProvider(
  preferences: TrayPreferences,
  options?: {
    override?: string | null;
    envProvider?: string | null;
    omarchyAgentPath?: string;
  },
): ProviderId {
  const override = parseProvider(options?.override);
  if (override) return override;

  if (preferences.mode === "fixed") return preferences.provider;

  const envProvider = parseProvider(
    options?.envProvider ?? process.env.MODEL_USAGE_DEFAULT_PROVIDER,
  );
  if (envProvider) return envProvider;

  const agentPath =
    options?.omarchyAgentPath ??
    join(
      process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
      "omarchy",
      "defaults",
      "agent",
    );
  const omarchyProvider = readOmarchyProvider(agentPath);
  if (omarchyProvider) return omarchyProvider;

  return preferences.provider;
}

export function agentToProvider(agent: string): ProviderId | undefined {
  switch (agent.trim().toLowerCase()) {
    case "codex":
      return "codex";
    case "claude":
    case "claude-code":
      return "claude";
    case "gemini":
    case "antigravity":
      return "antigravity";
    case "cursor":
      return "cursor";
    case "qwen":
    case "qwen-code":
      return "qwen";
    default:
      return undefined;
  }
}

function readOmarchyProvider(path: string): ProviderId | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return agentToProvider(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function parseProvider(value: string | null | undefined): ProviderId | undefined {
  if (!value) return undefined;
  const parsed = ProviderIdSchema.safeParse(value.trim().toLowerCase());
  return parsed.success ? parsed.data : agentToProvider(value);
}
