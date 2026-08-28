import type { ProviderId } from "@/lib/types";
import { startClaudeReauth } from "@/lib/providers/claude";
import { PERSONAL_ACCOUNT_LABEL } from "@/lib/personal-account";
import { runCommand, which } from "@/lib/process";

export type ReauthResult = {
  ok: boolean;
  message: string;
};

async function openMacTerminal(shellCommand: string): Promise<ReauthResult> {
  const appleScriptString = shellCommand
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
  const result = await runCommand(
    "/usr/bin/osascript",
    [
      "-e",
      `tell application "Terminal" to do script "${appleScriptString}"`,
      "-e",
      'tell application "Terminal" to activate',
    ],
    { timeoutMs: 10_000 },
  );
  if (result.code !== 0) {
    return {
      ok: false,
      message:
        result.stderr.trim() ||
        "Could not open Terminal. Run the login command manually.",
    };
  }
  return {
    ok: true,
    message: "Opened Terminal for sign-in. Finish there, then refresh this card.",
  };
}

async function openMacApp(appPath: string): Promise<ReauthResult> {
  const result = await runCommand("/usr/bin/open", ["-a", appPath], {
    timeoutMs: 10_000,
  });
  if (result.code !== 0) {
    return {
      ok: false,
      message:
        result.stderr.trim() || `Could not open ${appPath}. Launch it manually.`,
    };
  }
  return {
    ok: true,
    message: `Opened ${appPath}. Sign in as ${PERSONAL_ACCOUNT_LABEL}, then refresh this card.`,
  };
}

async function startCodexReauth(): Promise<ReauthResult> {
  const executable = await which("codex");
  if (!executable) {
    return {
      ok: false,
      message: "codex CLI not found on PATH. Install Codex, then try again.",
    };
  }
  if (process.platform === "darwin") {
    const shellCommand = [
      "clear",
      'echo "AI Capacity — personal Codex CLI login"',
      `echo "Sign in with your personal ChatGPT account."`,
      "echo",
      `${JSON.stringify(executable)} login`,
      "echo",
      'echo "Done. Return to AI Capacity and hit Refresh."',
    ].join("; ");
    return openMacTerminal(shellCommand);
  }
  const { spawn } = await import("node:child_process");
  const child = spawn(executable, ["login"], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  });
  child.unref();
  return {
    ok: true,
    message: "Started `codex login`. Finish sign-in, then refresh this card.",
  };
}

async function startCursorCliReauth(): Promise<ReauthResult> {
  const executable =
    (await which("cursor-agent")) ?? (await which("agent"));
  if (!executable) {
    return {
      ok: false,
      message:
        "cursor-agent CLI not found on PATH. Install Cursor CLI, then try again.",
    };
  }
  if (process.platform === "darwin") {
    const shellCommand = [
      "clear",
      'echo "AI Capacity — personal Cursor CLI login"',
      `echo "Sign in as ${PERSONAL_ACCOUNT_LABEL}."`,
      'echo "Do NOT use the Cursor IDE work/team profile."',
      "echo",
      `cd ${JSON.stringify(process.cwd())}`,
      `${JSON.stringify(executable)} login --trust`,
      "echo",
      'echo "Done. Return to AI Capacity and hit Refresh."',
    ].join("; ");
    const result = await openMacTerminal(shellCommand);
    if (result.ok) {
      return {
        ok: true,
        message: `Opened Terminal for Cursor CLI login (${PERSONAL_ACCOUNT_LABEL}). Finish there — not in Cursor IDE — then refresh.`,
      };
    }
    return result;
  }
  const { spawn } = await import("node:child_process");
  const child = spawn(executable, ["login", "--trust"], {
    detached: true,
    stdio: "ignore",
    cwd: process.cwd(),
    env: process.env,
  });
  child.unref();
  return {
    ok: true,
    message: `Started Cursor CLI login for ${PERSONAL_ACCOUNT_LABEL}. Finish sign-in, then refresh.`,
  };
}

async function startAntigravityReauth(): Promise<ReauthResult> {
  const executable = await which("agy");
  if (process.platform === "darwin" && executable) {
    const shellCommand = [
      "clear",
      'echo "AI Capacity — personal Antigravity CLI login"',
      `echo "Sign in as ${PERSONAL_ACCOUNT_LABEL} if prompted."`,
      'echo "The dashboard reads Keychain tokens — quit agy after sign-in."',
      'echo "The Antigravity IDE does not need to stay open."',
      "echo",
      JSON.stringify(executable),
    ].join("; ");
    const result = await openMacTerminal(shellCommand);
    if (result.ok) {
      return {
        ok: true,
        message: `Opened Terminal for Antigravity CLI login (${PERSONAL_ACCOUNT_LABEL}). Finish sign-in there, then refresh — you can quit agy afterward.`,
      };
    }
    return result;
  }
  if (process.platform === "darwin") {
    return openMacApp("/Applications/Antigravity.app");
  }
  if (!executable) {
    return {
      ok: false,
      message:
        "agy CLI not found on PATH. Install Antigravity CLI, sign in once, then refresh. The IDE does not need to stay open.",
    };
  }
  const { spawn } = await import("node:child_process");
  const child = spawn(executable, [], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  });
  child.unref();
  return {
    ok: true,
    message: `Started agy. Sign in as ${PERSONAL_ACCOUNT_LABEL}, then refresh this card. You can quit agy afterward.`,
  };
}

export async function startProviderReauth(
  provider: ProviderId,
): Promise<ReauthResult> {
  switch (provider) {
    case "claude":
      return startClaudeReauth();
    case "codex":
      return startCodexReauth();
    case "cursor":
      return startCursorCliReauth();
    case "antigravity":
      return startAntigravityReauth();
    default: {
      const _exhaustive: never = provider;
      return {
        ok: false,
        message: `Re-auth is not configured for ${_exhaustive}.`,
      };
    }
  }
}
