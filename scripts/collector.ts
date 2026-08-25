#!/usr/bin/env npx tsx
import { readFileSync } from "node:fs";
import { refreshZenFreeModels } from "../src/lib/opencode-zen";
import { refreshProvider } from "../src/lib/providers";
import { antigravityProvider } from "../src/lib/providers/antigravity";
import { claudeProvider } from "../src/lib/providers/claude";
import type { ProviderId } from "../src/lib/types";

async function main(): Promise<void> {
  const [, , command, target] = process.argv;

  if (!command || command === "help" || command === "--help") {
    printHelp();
    return;
  }

  if (command === "ingest") {
    if (target !== "claude" && target !== "antigravity") {
      throw new Error("Usage: collector ingest <claude|antigravity> [json-file-or-stdin]");
    }
    const file = process.argv[4];
    const rawText = file
      ? readFileSync(file, "utf8")
      : readFileSync(0, "utf8");
    const payload = JSON.parse(rawText) as unknown;
    const usage =
      target === "claude"
        ? await claudeProvider.ingestRaw(payload)
        : await antigravityProvider.ingestRaw(payload);
    console.log(JSON.stringify(usage, null, 2));
    return;
  }

  if (command === "refresh") {
    if (target === "zen") {
      const snapshot = await refreshZenFreeModels({ force: true });
      console.log(JSON.stringify(snapshot, null, 2));
      return;
    }
    const provider = (target ?? "codex") as ProviderId;
    const usage = await refreshProvider(provider, { force: true });
    console.log(JSON.stringify(usage, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

function printHelp(): void {
  console.log(`Local AI Usage collector

Usage:
  npm run collector -- ingest claude < payload.json
  npm run collector -- ingest antigravity < payload.json
  npm run collector -- refresh codex
  npm run collector -- refresh claude
  npm run collector -- refresh antigravity
  npm run collector -- refresh cursor
  npm run collector -- refresh zen
`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
