import { readFileSync } from "node:fs";
import type { Person } from "./types.js";

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

/** Minimal CSV reader. Supports quotes, escaped quotes, and commas inside quotes. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.some((part) => part.trim() !== "")) rows.push(row);
      row = [];
      continue;
    }
    cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((part) => part.trim() !== "")) rows.push(row);
  }
  if (rows.length === 0) return [];
  const header = rows[0].map((name) => unquote(name).trim().toLowerCase());
  return rows.slice(1).map((parts) => {
    const record: Record<string, string> = {};
    header.forEach((name, index) => {
      record[name] = unquote(parts[index] ?? "");
    });
    return record;
  });
}

function asPerson(record: Record<string, string>, source: Person["source"]): Person | null {
  const name = record.name?.trim() ?? "";
  if (!name) return null;
  return {
    name,
    role: record.role?.trim() ?? "",
    company: record.company?.trim() ?? "",
    notes: record.notes?.trim() ?? "",
    profile_url: (record.profile_url || record.url || "").trim(),
    channel: record.channel?.trim() ?? "",
    source,
    source_url: (record.source_url || record.profile_url || "").trim(),
    x_handle: (record.x_handle || record.handle || "").replace(/^@/, "").trim(),
    x_user_id: (record.x_user_id || "").trim(),
  };
}

export function loadContacts(filePath: string): Person[] {
  const text = readFileSync(filePath, "utf8");
  if (filePath.endsWith(".json")) {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error("contacts JSON must be an array");
    }
    return parsed.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const record: Record<string, string> = {};
      for (const [key, value] of Object.entries(row)) {
        if (typeof value === "string" || typeof value === "number") record[key.toLowerCase()] = String(value);
      }
      const person = asPerson(record, "contacts");
      return person ? [person] : [];
    });
  }
  return parseCsv(text).flatMap((row) => {
    const person = asPerson(row, "contacts");
    return person ? [person] : [];
  });
}
