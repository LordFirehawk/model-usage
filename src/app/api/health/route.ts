import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSqlite } from "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type HealthResponse = {
  ok: boolean;
  version: string;
  buildId: string | null;
  nodeAbi: string;
};

function readVersion(): string {
  try {
    const raw = readFileSync(path.join(process.cwd(), "package.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "version" in parsed &&
      typeof (parsed as { version: unknown }).version === "string"
    ) {
      return (parsed as { version: string }).version;
    }
  } catch {
    // fall through
  }
  return "0.0.0";
}

function readBuildId(): string | null {
  try {
    const buildPath = path.join(process.cwd(), ".next", "BUILD_ID");
    if (!existsSync(buildPath)) {
      return null;
    }
    const id = readFileSync(buildPath, "utf8").trim();
    return id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

export function GET(): NextResponse<HealthResponse> {
  let ok = false;
  try {
    getSqlite().prepare("SELECT 1").get();
    ok = true;
  } catch {
    ok = false;
  }

  return NextResponse.json({
    ok,
    version: readVersion(),
    buildId: readBuildId(),
    nodeAbi: process.versions.modules,
  });
}
