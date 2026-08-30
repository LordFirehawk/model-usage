"use strict";

const userAgent = process.env.npm_config_user_agent ?? "";
if (!userAgent.includes("pnpm")) {
  console.error(
    [
      "This repository uses pnpm.",
      "",
      "  pnpm install",
      "  pnpm dev",
      "",
    ].join("\n"),
  );
  process.exit(1);
}
