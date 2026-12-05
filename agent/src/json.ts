function matchBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Pulls each top-level JSON object out of a string that may contain more than one. */
export function extractJsonDocuments(text: string): unknown[] {
  const docs: unknown[] = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf("{", i);
    if (start < 0) break;
    const end = matchBrace(text, start);
    if (end < 0) {
      i = start + 1;
      continue;
    }
    try {
      docs.push(JSON.parse(text.slice(start, end + 1)));
      i = end + 1;
    } catch {
      i = start + 1;
    }
  }
  return docs;
}

export function parseJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : trimmed;
  const docs = extractJsonDocuments(body);
  if (docs.length === 0) throw new Error("model response had no JSON object");
  return docs[docs.length - 1];
}

export function extractOutputText(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const record = raw as Record<string, unknown>;
  const chunks: string[] = [];
  const output = Array.isArray(record.output) ? record.output : [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const message = item as Record<string, unknown>;
    const content = Array.isArray(message.content) ? message.content : [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const block = part as Record<string, unknown>;
      if (block.type === "output_text" && typeof block.text === "string") chunks.push(block.text);
    }
  }
  if (chunks.length > 0) return chunks.join("\n");
  if (typeof record.output_text === "string") return record.output_text;
  const choices = Array.isArray(record.choices) ? record.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  if (typeof message?.content === "string") return message.content;
  if (Array.isArray(message?.content)) {
    // Some providers return the reply as typed parts instead of one string.
    const parts = message.content.flatMap((part: unknown) => {
      if (typeof part === "string") return [part];
      const text = part && typeof part === "object" ? (part as Record<string, unknown>).text : undefined;
      return typeof text === "string" ? [text] : [];
    });
    return parts.join("");
  }
  return "";
}

export function extractCitations(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const record = raw as Record<string, unknown>;
  const urls = new Set<string>();
  if (Array.isArray(record.citations)) {
    for (const item of record.citations) {
      if (typeof item === "string") urls.add(item);
    }
  }
  const output = Array.isArray(record.output) ? record.output : [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = Array.isArray((item as Record<string, unknown>).content)
      ? ((item as Record<string, unknown>).content as unknown[])
      : [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const annotations = Array.isArray((part as Record<string, unknown>).annotations)
        ? ((part as Record<string, unknown>).annotations as unknown[])
        : [];
      for (const annotation of annotations) {
        if (!annotation || typeof annotation !== "object") continue;
        const url = (annotation as Record<string, unknown>).url;
        if (typeof url === "string") urls.add(url);
      }
    }
  }
  return [...urls];
}
