import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildZenFreeModelSnapshot,
  formatZenStamp,
  normalizePublishedDate,
  parseZenDocs,
  parseZenModelsCatalog,
  resolveZenFreeModels,
  stampInTimeZone,
  type ZenFreeModel,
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

describe("formatZenStamp", () => {
  it("formats without combining dateStyle with component options", () => {
    const formatted = formatZenStamp(
      "2026-08-23T15:32:00+02:00",
      "Africa/Johannesburg",
    );
    expect(formatted).toContain("2026");
    expect(formatted).toMatch(/GMT|UTC|SAST/);
  });

  it("returns the raw stamp when it is not a parseable date", () => {
    expect(formatZenStamp("not-a-date", "Africa/Johannesburg")).toBe("not-a-date");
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

  it("marks unrecognized pricing content unavailable", () => {
    const snapshot = buildZenFreeModelSnapshot({
      docs: "<html><body>Access denied</body></html>",
      modelsJson,
    });
    expect(snapshot).toMatchObject({
      available: false,
      models: [],
      error: "OpenCode Zen pricing data could not be recognized.",
    });
  });

  it("marks an invalid model catalog unavailable", () => {
    const snapshot = buildZenFreeModelSnapshot({
      docs,
      modelsJson: { error: "temporary upstream failure" },
    });
    expect(snapshot).toMatchObject({
      available: false,
      models: [],
      error: "OpenCode Zen returned an invalid model catalog.",
    });
  });
});

describe("date verb boundaries", () => {
  const docsFor = (bullet: string): string =>
    [
      "# Zen",
      "",
      "## Pricing",
      "",
      "| Model | Input | Output |",
      "| ----- | ----- | ------ |",
      "| Test Model | Free | Free |",
      "",
      "The free models:",
      "",
      `- ${bullet}`,
    ].join("\n");

  const resolve = (docs: string): ZenFreeModel[] =>
    resolveZenFreeModels({
      docs,
      modelsJson: {
        object: "list",
        data: [{ id: "test-model", object: "model", created: 1 }],
      },
    });

  it("does not fabricate end dates from verbs embedded in words", () => {
    const models = resolve(docsFor("Test Model is free into September 18, 2026."));
    expect(models[0]?.to).toBeUndefined();
    expect(models[0]?.toStatus).toBe("unpublished");
  });

  it("still reads real end dates after the boundary fix", () => {
    const models = resolve(docsFor("Test Model is free until September 18, 2026."));
    expect(models[0]?.to).toBe("2026-09-18");
    expect(models[0]?.toStatus).toBe("published");
  });
});

describe("model id resolution status", () => {
  const docsForMystery = [
    "# Zen",
    "",
    "## Pricing",
    "",
    "| Model | Input | Output |",
    "| ----- | ----- | ------ |",
    "| Mystery Model | Free | Free |",
  ].join("\n");

  it("marks ids as guessed when neither catalog nor API list confirms them", () => {
    const models = resolveZenFreeModels({
      docs: docsForMystery,
      modelsJson: { object: "list", data: [] },
    });
    expect(models[0]).toMatchObject({ id: "mystery-model", idStatus: "guessed" });
  });

  it("marks ids as verified when the API list contains them", () => {
    const models = resolveZenFreeModels({
      docs: docsForMystery,
      modelsJson: {
        object: "list",
        data: [{ id: "mystery-model", object: "model", created: 1 }],
      },
    });
    expect(models[0]).toMatchObject({ id: "mystery-model", idStatus: "verified" });
  });

  it("marks catalog-backed ids as verified", () => {
    const byId = new Map(
      resolveZenFreeModels({ docs, modelsJson }).map((model) => [model.id, model]),
    );
    expect(byId.get("big-pickle")?.idStatus).toBe("verified");
  });
});

describe("free-model note matching", () => {
  it("does not attach a longer model's dates to a prefix model", () => {
    const source = [
      "# Zen",
      "",
      "| Model | Input | Output |",
      "| ----- | ----- | ------ |",
      "| GPT 5 | Free | Free |",
      "| GPT 5 Nano | Free | Free |",
      "",
      "The free models:",
      "",
      "- GPT 5 Nano is free until September 18, 2026.",
    ].join("\n");
    const resolved = resolveZenFreeModels({
      docs: source,
      modelsJson: {
        data: [{ id: "gpt-5" }, { id: "gpt-5-nano" }],
      },
    });
    expect(resolved.find((model) => model.id === "gpt-5")?.to).toBeUndefined();
    expect(resolved.find((model) => model.id === "gpt-5-nano")?.to).toBe(
      "2026-09-18",
    );
  });
});
