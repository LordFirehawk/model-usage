import {
  ZenModelsApiSchema,
  type ModelIdStatus,
  type ZenCatalogEntry,
  type ZenDocsParse,
  type ZenFreeModel,
  type ZenFreeNote,
  type ZenPricingRow,
} from "@/lib/opencode-zen/types";

const MONTHS =
  "January|February|March|April|May|June|July|August|September|October|November|December";
const MONTH_INDEX: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const PUBLISHED_DATE_PATTERN = new RegExp(
  String.raw`(?:(${MONTHS})\s+(\d{1,2}),?\s+(\d{4})|(\d{1,2})\s+(${MONTHS})\s+(\d{4})|(\d{4})-(\d{2})-(\d{2}))`,
  "i",
);

type ParsedTable = {
  headers: string[];
  rows: string[][];
};

export function parseZenModelsCatalog(json: unknown): string[] {
  const parsed = ZenModelsApiSchema.safeParse(json);
  if (!parsed.success) {
    return [];
  }
  return parsed.data.data
    .map((item) => item.id.trim())
    .filter((id) => id.length > 0);
}

export function parseZenDocs(source: string): ZenDocsParse {
  const text = looksLikeHtml(source) ? htmlToText(source) : source;
  const tables = [
    ...parseMarkdownTables(text),
    ...(looksLikeHtml(source) ? parseHtmlTables(source) : []),
  ];

  const catalog = tables.flatMap(catalogFromTable);
  const pricing = tables.flatMap(pricingFromTable);
  const notes = parseFreeModelNotes(
    text,
    uniqueNames([...catalog.map((row) => row.displayName), ...pricing.map((row) => row.displayName)]),
  );

  return { catalog: dedupeCatalog(catalog), pricing, notes };
}

export function resolveZenFreeModels(input: {
  docs: string;
  modelsJson: unknown;
}): ZenFreeModel[] {
  const docs = parseZenDocs(input.docs);
  const apiIds = parseZenModelsCatalog(input.modelsJson);
  const seen = new Set<string>();
  const models: ZenFreeModel[] = [];

  for (const row of docs.pricing) {
    if (!row.isFree) {
      continue;
    }
    const displayName = stripQualifier(row.displayName);
    const resolved = resolveModelId(displayName, docs.catalog, apiIds);
    const key = `${normalizeName(displayName)}::${resolved.id}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    const note = matchNote(displayName, docs.notes);
    const from = note?.from;
    const to = note?.to;
    models.push({
      id: resolved.id,
      idStatus: resolved.status,
      displayName,
      fromStatus: from ? "published" : "unpublished",
      toStatus: to ? "published" : "unpublished",
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(note?.limitedTime && !to ? { note: "limited time" } : {}),
    });
  }

  return models.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export function resolveModelId(
  displayName: string,
  catalog: ZenCatalogEntry[],
  apiIds: string[],
): { id: string; status: ModelIdStatus } {
  const target = normalizeName(displayName);
  const catalogHit = catalog.find(
    (entry) => normalizeName(entry.displayName) === target,
  );
  if (catalogHit) {
    return { id: catalogHit.id, status: "verified" };
  }

  const apiSet = new Set(apiIds);
  const candidates = slugCandidates(displayName);
  for (const candidate of candidates) {
    if (apiSet.has(candidate)) {
      return { id: candidate, status: "verified" };
    }
  }
  return { id: candidates[0] ?? slugify(displayName), status: "guessed" };
}

function catalogFromTable(table: ParsedTable): ZenCatalogEntry[] {
  const modelIdx = headerIndex(table.headers, ["model"]);
  const idIdx = headerIndex(table.headers, ["model id", "id"]);
  if (modelIdx === undefined || idIdx === undefined || modelIdx === idIdx) {
    return [];
  }
  const entries: ZenCatalogEntry[] = [];
  for (const row of table.rows) {
    const displayName = stripQualifier(row[modelIdx] ?? "");
    const id = (row[idIdx] ?? "").trim();
    if (displayName.length === 0 || id.length === 0) {
      continue;
    }
    entries.push({ displayName, id });
  }
  return entries;
}

function pricingFromTable(table: ParsedTable): ZenPricingRow[] {
  const modelIdx = headerIndex(table.headers, ["model"]);
  const inputIdx = headerIndex(table.headers, ["input"]);
  if (modelIdx === undefined || inputIdx === undefined) {
    return [];
  }
  const rows: ZenPricingRow[] = [];
  for (const row of table.rows) {
    const displayName = (row[modelIdx] ?? "").trim();
    const input = (row[inputIdx] ?? "").trim();
    if (displayName.length === 0 || input.length === 0) {
      continue;
    }
    rows.push({
      displayName,
      input,
      isFree: isFreePrice(input),
    });
  }
  return rows;
}

function parseFreeModelNotes(text: string, knownNames: string[]): ZenFreeNote[] {
  const section = extractFreeModelsSection(text);
  if (section === undefined) {
    return [];
  }
  const bullets = section
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+\.)\s+/, "").trim())
    .filter((line) => line.length > 0 && !/^contact us\b/i.test(line));

  return bullets.map((bullet) => {
    const { displayName, rest } = splitNoteName(bullet, knownNames);
    const from = extractPublishedDate(rest, ["from", "starting", "since"]);
    const to = extractPublishedDate(rest, ["until", "through", "to", "ending"]);
    return {
      displayName,
      text: bullet,
      limitedTime: /limited time/i.test(rest) || /limited time/i.test(bullet),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    };
  });
}

function extractFreeModelsSection(text: string): string | undefined {
  const match = text.match(
    /the free models:\s*([\s\S]*?)(?:\n\s*(?:#{1,6}\s|contact us\b)|$)/i,
  );
  return match?.[1]?.trim();
}

function splitNoteName(
  bullet: string,
  knownNames: string[],
): { displayName: string; rest: string } {
  const sorted = [...knownNames].sort((a, b) => b.length - a.length);
  const lower = bullet.toLowerCase();
  for (const name of sorted) {
    const needle = name.toLowerCase();
    if (lower.startsWith(needle)) {
      return {
        displayName: stripQualifier(name),
        rest: bullet.slice(name.length).trim(),
      };
    }
  }
  const prefix = bullet.match(/^(.*?)(?:\s+is\b|\s+ended\b)/i);
  return {
    displayName: stripQualifier(prefix?.[1] ?? bullet),
    rest: bullet.slice(prefix?.[1]?.length ?? 0).trim(),
  };
}

function extractPublishedDate(
  text: string,
  verbs: string[],
): string | undefined {
  const verb = verbs.join("|");
  const match = text.match(
    new RegExp(`\\b(?:${verb})\\s+${PUBLISHED_DATE_PATTERN.source}`, "i"),
  );
  if (!match) {
    return undefined;
  }
  return normalizePublishedDate(match[0].replace(new RegExp(`^(?:${verb})\\s+`, "i"), ""));
}

export function normalizePublishedDate(raw: string): string | undefined {
  const match = raw.trim().match(PUBLISHED_DATE_PATTERN);
  if (!match) {
    return undefined;
  }
  if (match[1] && match[2] && match[3]) {
    return isoDate(Number(match[3]), monthNumber(match[1]), Number(match[2]));
  }
  if (match[4] && match[5] && match[6]) {
    return isoDate(Number(match[6]), monthNumber(match[5]), Number(match[4]));
  }
  if (match[7] && match[8] && match[9]) {
    return isoDate(Number(match[7]), Number(match[8]), Number(match[9]));
  }
  return undefined;
}

function isoDate(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return undefined;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
}

function monthNumber(name: string): number {
  return MONTH_INDEX[name.toLowerCase()] ?? 0;
}

function matchNote(displayName: string, notes: ZenFreeNote[]): ZenFreeNote | undefined {
  const target = normalizeName(displayName);
  return notes.find((note) => normalizeName(note.displayName) === target);
}

function parseMarkdownTables(text: string): ParsedTable[] {
  const tables: ParsedTable[] = [];
  const lines = text.split(/\r?\n/);
  let index = 0;
  while (index < lines.length) {
    const headerLine = lines[index];
    const separatorLine = lines[index + 1];
    if (
      headerLine !== undefined &&
      separatorLine !== undefined &&
      isPipeRow(headerLine) &&
      isSeparatorRow(separatorLine)
    ) {
      const headers = splitPipeRow(headerLine);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length) {
        const line = lines[index];
        if (line === undefined || !isPipeRow(line) || isSeparatorRow(line)) {
          break;
        }
        rows.push(splitPipeRow(line));
        index += 1;
      }
      tables.push({ headers, rows });
      continue;
    }
    index += 1;
  }
  return tables;
}

function parseHtmlTables(html: string): ParsedTable[] {
  const tables: ParsedTable[] = [];
  const tableMatches = html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi);
  for (const tableMatch of tableMatches) {
    const body = tableMatch[1] ?? "";
    const rowMatches = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (rowMatches.length === 0) {
      continue;
    }
    const parsedRows = rowMatches.map((rowMatch) => {
      const cells = [...(rowMatch[1] ?? "").matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)];
      return cells.map((cell) => decodeEntities(stripTags(cell[1] ?? "")).trim());
    });
    const headers = parsedRows[0] ?? [];
    const rows = parsedRows.slice(1);
    if (headers.length > 0) {
      tables.push({ headers, rows });
    }
  }
  return tables;
}

function looksLikeHtml(source: string): boolean {
  return /<table\b|<html\b|<div\b/i.test(source);
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, " ");
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function isPipeRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.includes("|", 1);
}

function isSeparatorRow(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitPipeRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => decodeEntities(cell).replace(/`/g, "").trim());
}

function headerIndex(headers: string[], aliases: string[]): number | undefined {
  const normalized = headers.map((header) => normalizeName(header));
  for (const alias of aliases) {
    const index = normalized.indexOf(alias);
    if (index >= 0) {
      return index;
    }
  }
  return undefined;
}

function isFreePrice(value: string): boolean {
  return /^free$/i.test(value.trim());
}

export function stripQualifier(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
}

export function normalizeName(name: string): string {
  return stripQualifier(name)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function slugify(name: string): string {
  return normalizeName(name).replace(/\s+/g, "-");
}

function slugCandidates(displayName: string): string[] {
  const base = slugify(displayName);
  const candidates = [base];
  if (base.endsWith("-free")) {
    candidates.push(base.slice(0, -"-free".length));
  } else {
    candidates.push(`${base}-free`);
  }
  return [...new Set(candidates.filter((item) => item.length > 0))];
}

function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    const cleaned = stripQualifier(name);
    const key = normalizeName(cleaned);
    if (key.length === 0 || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

function dedupeCatalog(catalog: ZenCatalogEntry[]): ZenCatalogEntry[] {
  const seen = new Set<string>();
  const result: ZenCatalogEntry[] = [];
  for (const entry of catalog) {
    const key = `${normalizeName(entry.displayName)}::${entry.id}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(entry);
  }
  return result;
}
