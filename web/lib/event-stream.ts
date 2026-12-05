export interface EventFrame {
  /** The SSE id, when the frame carried one. A reconnect sends the last one back. */
  id?: string;
  event: string;
  data: unknown;
}

export async function* readEventStream(body: ReadableStream<Uint8Array>): AsyncGenerator<EventFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  function parse(frame: string): EventFrame | undefined {
    let event = "message";
    let id: string | undefined;
    let beat = false;
    const data: string[] = [];

    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("id:")) id = line.slice(3).trim();
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      if (line.startsWith(": ping")) beat = true;
    }

    if (!data.length) return beat ? { event: "ping", data: null } : undefined;
    return { id, event, data: JSON.parse(data.join("\n")) };
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let separator: RegExpMatchArray | null;
      while ((separator = buffer.match(/\r?\n\r?\n/))) {
        const offset = separator.index ?? 0;
        const frame = parse(buffer.slice(0, offset));
        buffer = buffer.slice(offset + separator[0].length);
        if (frame) yield frame;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
