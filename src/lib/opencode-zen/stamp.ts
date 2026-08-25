import { ZEN_SNAPSHOT_TIME_ZONE } from "@/lib/opencode-zen/types";

export function stampInTimeZone(
  date: Date = new Date(),
  timeZone: string = ZEN_SNAPSHOT_TIME_ZONE,
): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes): string => {
    return parts.find((part) => part.type === type)?.value ?? "";
  };

  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}${offsetForTimeZone(date, timeZone)}`;
}

export function offsetForTimeZone(date: Date, timeZone: string): string {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  })
    .formatToParts(date)
    .find((part) => part.type === "timeZoneName")?.value;

  if (name === "GMT" || name === "UTC") {
    return "+00:00";
  }

  const match = name?.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/i);
  if (!match) {
    return "+00:00";
  }
  const sign = match[1] ?? "+";
  const hours = (match[2] ?? "00").padStart(2, "0");
  const minutes = (match[3] ?? "00").padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}

export function formatZenStamp(
  recordedAt: string,
  timeZone: string = ZEN_SNAPSHOT_TIME_ZONE,
): string {
  const date = new Date(recordedAt);
  if (Number.isNaN(date.getTime())) {
    return recordedAt;
  }
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(date);
}
