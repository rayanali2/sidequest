"use client";

import { useEffect, useState } from "react";
import { StandIn } from "@/components/stand-in";

function useTyped(text: string, start: number) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCount(text.length);
      return;
    }
    setCount(0);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown = 0;
    const step = () => {
      shown += 2;
      setCount(Math.min(shown, text.length));
      if (shown < text.length) timer = setTimeout(step, 22);
    };
    timer = setTimeout(step, start);
    return () => clearTimeout(timer);
  }, [text, start]);
  return text.slice(0, count);
}

const bare = (value: string) => value.replace(/^["“]|["”]$/g, "");
// A scripted vouch can start with the speaker's name ("Rythm Panchal: ..."). The card already names them.
const spoken = (value: string) => bare(value).replace(/^[A-Z][\w'’-]+(?:\s+[A-Z][\w'’-]+){0,2}:\s+/, "");

/** The two lines at the invite: the note the agent wrote to the Helper, and the Scout's vouch. Written out as they land. A vouch the Scout typed (`typed`) is theirs, so it carries no AI mark. */
export function DraftCard({ message, vouch, scout, typed = false }: { message: string; vouch: string; scout: string; typed?: boolean }) {
  const note = bare(message);
  const word = spoken(vouch);
  const typedNote = useTyped(note, 200);
  const typedWord = useTyped(word, 200 + note.length * 11 + 300);
  if (!note && !word) return null;
  return (
    <div className="draft" aria-label="Drafted by the agent">
      {note && <p className="draft-note">{typedNote}<span aria-hidden="true" className="draft-caret" data-on={typedNote.length < note.length} /></p>}
      {word && <p className="draft-vouch"><span>{scout.split(/\s+/)[0]}</span> {typedWord} {typedWord.length === word.length && !typed && <StandIn />}</p>}
    </div>
  );
}
