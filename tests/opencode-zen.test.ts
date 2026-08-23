import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildZenFreeModelSnapshot,
  normalizePublishedDate,
  parseZenDocs,
  parseZenModelsCatalog,
  resolveZenFreeModels,
  stampInTimeZone,
} from "../src/lib/opencode-zen";

const docs = readFileSync(
  path.join(__dirname, "../src/fixtures/opencode-zen-docs.md"),
  "utf8",
);
const modelsJson = JSON.parse(
  readFileSync(
    path.join(__dirname, "../src/fixtures/opencode-zen-models.json"),
    "utf8",
  ),
) as unknown;

describe("parseZenModelsCatalog", () => {
  it("reads ids only from the public models list", () => {
    expect(parseZenModelsCatalog(modelsJson)).toContain("deepseek-v4-flash-free");
    expect(parseZenModelsCatalog(modelsJson)).toContain("laguna-s-2.1-free");
  });

  it("rejects payloads that are not a model list", () => {
    expect(parseZenModelsCatalog({ data: "nope" })).toEqual([]);
  });
});

describe("resolveZenFreeModels", () => {
  const models = resolveZenFreeModels({ docs, modelsJson });
  const byId = new Map(models.map((model) => [model.id, model]));

  it("includes current Free pricing rows with catalog ids", () => {
    expect(byId.get("big-pickle")?.displayName).toBe("Big Pickle");
    expect(byId.get("x-preview-f-free")?.displayName).toBe("Ox Alpha Free");
    expect(byId.get("mimo-v2.5-free")?.displayName).toBe("MiMo-V2.5 Free");
    expect(byId.get("hy3-free")?.displayName).toBe("Hy3 Free");
  });

  it("excludes paid pricing rows even when they are cheap", () => {
    expect(byId.has("gpt-5-nano")).toBe(false);
    expect(models.some((model) => /minimax/i.test(model.displayName))).toBe(false);
  });

  it("excludes leftover API ids after the promo left the Free table", () => {
    expect(byId.has("deepseek-v4-flash-free")).toBe(false);
    expect(byId.has("deepseek-v4-flash")).toBe(false);
    expect(byId.has("laguna-s-2.1-free")).toBe(false);
  });

  it("does not invent from/to when docs only say limited time", () => {
    const pickle = byId.get("big-pickle");
    expect(pickle?.from).toBeUndefined();
    expect(pickle?.to).toBeUndefined();
    expect(pickle?.fromStatus).toBe("unpublished");
    expect(pickle?.toStatus).toBe("unpublished");
    expect(pickle?.note).toBe("limited time");
  });

  it("stores published from/to only when the docs print those dates", () => {
    const dated = byId.get("dated-promo-free");
    expect(dated?.from).toBeUndefined();
    expect(dated).toMatchObject({
      to: "2026-09-18",
      fromStatus: "unpublished",
      toStatus: "published",
    });
    expect(byId.get("windowed-promo-free")).toMatchObject({
      from: "2026-01-02",
      to: "2026-02-01",
      fromStatus: "published",
      toStatus: "published",
    });
  });

  it("does not treat an unrelated discount date as a free-model window", () => {
    expect(byId.get("big-pickle")?.to).toBeUndefined();
    expect(byId.get("hy3-free")?.to).toBeUndefined();
  });
});

describe("parseZenDocs html tables", () => {
  it("reads Free vs paid rows from HTML", () => {
    const html = `
      <h2>Endpoints</h2>
      <table>
        <tr><th>Model</th><th>Model ID</th></tr>
        <tr><td>Big Pickle</td><td>big-pickle</td></tr>
        <tr><td>DeepSeek V4 Flash Free</td><td>deepseek-v4-flash-free</td></tr>
      </table>
      <h2>Pricing</h2>
      <table>
        <tr><th>Model</th><th>Input</th><th>Output</th></tr>
        <tr><td>Big Pickle</td><td>Free</td><td>Free</td></tr>
        <tr><td>DeepSeek V4 Flash</td><td>$0.22</td><td>$0.66</td></tr>
      </table>
      <p>The free models:</p>
      <ul>
        <li>Big Pickle is a stealth model that's free on OpenCode for a limited time.</li>
      </ul>
    `;
    const parsed = parseZenDocs(html);
    expect(parsed.pricing.filter((row) => row.isFree).map((row) => row.displayName)).toEqual([
      "Big Pickle",
    ]);
    expect(
      resolveZenFreeModels({
        docs: html,
        modelsJson: {
          object: "list",
          data: [
            { id: "big-pickle", object: "model", created: 1, owned_by: "opencode" },
            { id: "deepseek-v4-flash-free", object: "model", created: 1, owned_by: "opencode" },
          ],
        },
      }).map((model) => model.id),
    ).toEqual(["big-pickle"]);
  });
});

describe("normalizePublishedDate", () => {
  it("normalizes printed calendar dates and rejects unknown text", () => {
    expect(normalizePublishedDate("September 18, 2026")).toBe("2026-09-18");
    expect(normalizePublishedDate("18 September 2026")).toBe("2026-09-18");
    expect(normalizePublishedDate("2026-09-18")).toBe("2026-09-18");
    expect(normalizePublishedDate("limited time")).toBeUndefined();
  });
});

describe("stampInTimeZone", () => {
  it("stamps Africa/Johannesburg with a SAST offset", () => {
    const stamped = stampInTimeZone(
      new Date("2026-08-23T13:32:00.000Z"),
      "Africa/Johannesburg",
    );
    expect(stamped).toBe("2026-08-23T15:32:00+02:00");
  });
});

describe("buildZenFreeModelSnapshot", () => {
  it("records a timezone-aware refresh stamp and the resolved free set", () => {
    const snapshot = buildZenFreeModelSnapshot({
      docs,
      modelsJson,
      at: new Date("2026-08-23T13:32:00.000Z"),
    });
    expect(snapshot.available).toBe(true);
    expect(snapshot.recordedAt).toBe("2026-08-23T15:32:00+02:00");
    expect(snapshot.recordedAtUtc).toBe("2026-08-23T13:32:00.000Z");
    expect(snapshot.timeZone).toBe("Africa/Johannesburg");
    expect(snapshot.models.map((model) => model.id)).toEqual([
      "big-pickle",
      "dated-promo-free",
      "hy3-free",
      "mimo-v2.5-free",
      "x-preview-f-free",
      "windowed-promo-free",
    ]);
  });
});
