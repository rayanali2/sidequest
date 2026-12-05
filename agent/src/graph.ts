import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { parseCsv } from "./contacts.js";
import type { Person } from "./types.js";

export interface AppUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  linkedin_url: string;
  x_handle: string;
  onboarded: boolean;
}

interface ContactRow {
  id: string;
  owner_id: string;
  name: string;
  role: string;
  company: string;
  notes: string;
  email: string;
  phone: string;
  linkedin_url: string;
  tags: string;
  profile_url: string;
  x_handle: string;
  linked_user_id: string;
}

function tagsOf(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    /* plain text tags */
  }
  return value
    .split(/[|,]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function rowToPerson(row: ContactRow): Person {
  const tags = tagsOf(row.tags);
  return {
    name: row.name,
    role: row.role,
    company: row.company,
    notes: [row.notes, tags.length > 0 ? `tags: ${tags.join(" ")}` : ""].filter((part) => part.length > 0).join(" "),
    profile_url: row.profile_url,
    channel: row.email ? "email" : row.phone ? "sms" : row.linkedin_url ? "linkedin" : "",
    source: "contacts",
    source_url: row.profile_url || row.linkedin_url,
    x_handle: row.x_handle,
    x_user_id: "",
    email: row.email,
    phone: row.phone,
    linkedin_url: row.linkedin_url,
    tags,
    user_id: row.linked_user_id,
  };
}

export function findUserByName(db: DatabaseSync, name: string): AppUser | null {
  const row = db.prepare("SELECT * FROM users WHERE lower(name) = lower(?)").get(name.trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    phone: String(row.phone),
    linkedin_url: String(row.linkedin_url),
    x_handle: String(row.x_handle),
    onboarded: Number(row.onboarded) === 1,
  };
}

export function listUsers(db: DatabaseSync): AppUser[] {
  const rows = db.prepare("SELECT * FROM users ORDER BY name ASC").all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    phone: String(row.phone),
    linkedin_url: String(row.linkedin_url),
    x_handle: String(row.x_handle),
    onboarded: Number(row.onboarded) === 1,
  }));
}

export function createUser(
  db: DatabaseSync,
  input: { name: string; email?: string; phone?: string; linkedin_url?: string; x_handle?: string },
  now: number,
): AppUser {
  const id = `user_${randomBytes(4).toString("hex")}`;
  db.prepare(
    `INSERT INTO users (id, name, email, phone, linkedin_url, x_handle, onboarded, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(id, input.name.trim(), input.email?.trim() ?? "", input.phone?.trim() ?? "", input.linkedin_url?.trim() ?? "", input.x_handle?.trim().replace(/^@/, "") ?? "", now);
  const user = findUserByName(db, input.name.trim());
  if (!user) throw new Error("user was not stored");
  return user;
}

export function listOnboardedScouts(db: DatabaseSync, ownerId: string): Person[] {
  const rows = db
    .prepare(
      `SELECT c.* FROM contacts c
       JOIN users u ON u.id = c.linked_user_id
       WHERE c.owner_id = ? AND u.onboarded = 1
       ORDER BY c.name ASC`,
    )
    .all(ownerId) as unknown as ContactRow[];
  return rows.map(rowToPerson);
}

export function listOwnedContacts(db: DatabaseSync, ownerId: string): Person[] {
  const rows = db.prepare("SELECT * FROM contacts WHERE owner_id = ? ORDER BY name ASC").all(ownerId) as unknown as ContactRow[];
  return rows.map(rowToPerson);
}

export interface ContactInput {
  name: string;
  role?: string;
  company?: string;
  notes?: string;
  email?: string;
  phone?: string;
  linkedin_url?: string;
  tags?: string[] | string;
  profile_url?: string;
  x_handle?: string;
  linked_user_id?: string;
}

function asTags(value: string[] | string | undefined): string {
  if (Array.isArray(value)) return JSON.stringify(value.map((item) => item.trim()).filter((item) => item.length > 0));
  if (typeof value === "string" && value.trim()) return JSON.stringify(tagsOf(value));
  return "[]";
}

export function importContacts(db: DatabaseSync, ownerId: string, rows: ContactInput[], now: number): number {
  const owner = db.prepare("SELECT id FROM users WHERE id = ?").get(ownerId);
  if (!owner) throw new Error("user not found");
  const insert = db.prepare(
    `INSERT INTO contacts (
      id, owner_id, name, role, company, notes, email, phone, linkedin_url, tags, profile_url, x_handle, linked_user_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let added = 0;
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) continue;
    const email = row.email?.trim() ?? "";
    const existing = db
      .prepare("SELECT id FROM contacts WHERE owner_id = ? AND lower(name) = lower(?) AND lower(email) = lower(?)")
      .get(ownerId, name, email);
    if (existing) continue;
    insert.run(
      `c_${randomBytes(4).toString("hex")}`,
      ownerId,
      name,
      row.role?.trim() ?? "",
      row.company?.trim() ?? "",
      row.notes?.trim() ?? "",
      email,
      row.phone?.trim() ?? "",
      row.linkedin_url?.trim() ?? "",
      asTags(row.tags),
      row.profile_url?.trim() ?? "",
      row.x_handle?.trim().replace(/^@/, "") ?? "",
      row.linked_user_id?.trim() ?? "",
      now,
    );
    added += 1;
  }
  return added;
}

export function contactsFromCsv(text: string): ContactInput[] {
  return parseCsv(text).flatMap((row) => {
    const name = row.name?.trim() ?? "";
    if (!name) return [];
    return [
      {
        name,
        role: row.role,
        company: row.company,
        notes: row.notes,
        email: row.email,
        phone: row.phone,
        linkedin_url: row.linkedin_url,
        tags: row.tags,
        profile_url: row.profile_url,
        x_handle: row.x_handle || row.handle,
        linked_user_id: row.linked_user_id || row.user_id,
      },
    ];
  });
}

export function contactsFromJson(value: unknown): ContactInput[] {
  const rows = Array.isArray(value) ? value : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (typeof item.name !== "string" || !item.name.trim()) return [];
    const tags = Array.isArray(item.tags) ? item.tags.filter((tag): tag is string => typeof tag === "string") : typeof item.tags === "string" ? item.tags : undefined;
    return [
      {
        name: item.name,
        role: typeof item.role === "string" ? item.role : "",
        company: typeof item.company === "string" ? item.company : "",
        notes: typeof item.notes === "string" ? item.notes : "",
        email: typeof item.email === "string" ? item.email : "",
        phone: typeof item.phone === "string" ? item.phone : "",
        linkedin_url: typeof item.linkedin_url === "string" ? item.linkedin_url : "",
        tags,
        profile_url: typeof item.profile_url === "string" ? item.profile_url : "",
        x_handle: typeof item.x_handle === "string" ? item.x_handle : "",
        linked_user_id: typeof item.linked_user_id === "string" ? item.linked_user_id : "",
      },
    ];
  });
}
