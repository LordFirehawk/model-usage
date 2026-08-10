import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";

const execFileAsync = promisify(execFile);

export async function which(command: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("/usr/bin/which", [command], {
      timeout: 5_000,
      env: process.env,
    });
    const path = stdout.trim().split("\n")[0]?.trim();
    return path && path.length > 0 ? path : undefined;
  } catch {
    return undefined;
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function runCommand(
  executable: string,
  args: string[],
  options?: {
    timeoutMs?: number;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(executable, args, {
      timeout: options?.timeoutMs ?? 15_000,
      cwd: options?.cwd,
      env: options?.env ?? process.env,
      maxBuffer: 5 * 1024 * 1024,
      encoding: "utf8",
    });
    return { stdout: String(stdout), stderr: String(stderr), code: 0 };
  } catch (error: unknown) {
    const err = error as {
      code?: number | string;
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      message?: string;
      killed?: boolean;
    };
    return {
      stdout: String(err.stdout ?? ""),
      stderr: String(err.stderr ?? err.message ?? "Command failed"),
      code: typeof err.code === "number" ? err.code : 1,
    };
  }
}

export function parseVersionLine(output: string): string | undefined {
  const line = output.trim().split("\n")[0]?.trim();
  if (!line) {
    return undefined;
  }
  const match = line.match(/(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)/);
  return match?.[1] ?? line;
}

export function isoNow(): string {
  return new Date().toISOString();
}

export function unixSecondsToIso(seconds: number | null | undefined): string | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
    return undefined;
  }
  return new Date(seconds * 1000).toISOString();
}

export function formatCountdown(isoDate: string | undefined): string | undefined {
  if (!isoDate) {
    return undefined;
  }
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) {
    return undefined;
  }
  const diffMs = target - Date.now();
  if (diffMs <= 0) {
    return "now";
  }
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

export function windowLabelFromMinutes(minutes: number | null | undefined): string {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) {
    return "Window";
  }
  if (minutes === 300) {
    return "5 hour";
  }
  if (minutes === 10080) {
    return "Weekly";
  }
  if (minutes % (60 * 24) === 0) {
    const days = minutes / (60 * 24);
    return days === 7 ? "Weekly" : `${days}-day`;
  }
  if (minutes % 60 === 0) {
    return `${minutes / 60} hour`;
  }
  return `${minutes} min`;
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
