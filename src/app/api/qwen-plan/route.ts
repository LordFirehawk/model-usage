import { NextResponse } from "next/server";
import { z } from "zod";
import { getQwenEstimate, QwenPlanSchema, readQwenPlan, writeQwenPlan } from "@/lib/providers/qwen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UpdateSchema = z.object({
  tier: z.string().trim().min(1).optional(),
  monthlyCredits: z.number().finite().positive().optional(),
  renewalDay: z.number().int().min(1).max(31).optional(),
  renewalTimeUtc: QwenPlanSchema.shape.renewalTimeUtc,
  calibration: QwenPlanSchema.shape.calibration,
  consoleUsedCredits: z.number().finite().nonnegative().optional(),
}).strict();

function estimate(plan: ReturnType<typeof readQwenPlan>) {
  try { return getQwenEstimate(plan); } catch { return null; }
}
function isLocalWrite(request: Request): boolean {
  try {
    const url = new URL(request.url);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return false;
    const origin = request.headers.get("origin");
    return !origin || new URL(origin).origin === url.origin;
  } catch { return false; }
}
export async function GET(): Promise<NextResponse> {
  const config = readQwenPlan();
  return NextResponse.json({ config, estimate: estimate(config) });
}
export async function PUT(request: Request): Promise<NextResponse> {
  if (!isLocalWrite(request)) return NextResponse.json({ error: "Local same-origin requests only." }, { status: 403 });
  let json: unknown;
  try { json = await request.json(); } catch { return NextResponse.json({ error: "Expected a JSON request body." }, { status: 400 }); }
  const parsed = UpdateSchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "Invalid Qwen plan.", issues: parsed.error.issues }, { status: 400 });
  const { consoleUsedCredits, ...updates } = parsed.data;
  const previous = readQwenPlan();
  const config = QwenPlanSchema.parse({ ...previous, ...updates });
  const windowMoved = (updates.renewalDay !== undefined && updates.renewalDay !== previous.renewalDay)
    || (updates.renewalTimeUtc !== undefined && updates.renewalTimeUtc !== previous.renewalTimeUtc);
  if (windowMoved && updates.calibration === undefined) delete config.calibration;
  if (consoleUsedCredits !== undefined) {
    const current = estimate(config);
    if (!current || current.rawCredits <= 0) return NextResponse.json({ error: "A positive local estimate is required for calibration." }, { status: 400 });
    config.calibration = { consoleUsedCredits, estimatedCreditsAtCalibration: current.rawCredits, at: new Date().toISOString() };
  }
  const saved = writeQwenPlan(config);
  return NextResponse.json({ config: saved, estimate: estimate(saved) });
}
