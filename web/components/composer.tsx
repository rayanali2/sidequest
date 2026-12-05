"use client";

import { type FormEvent, type KeyboardEvent, useEffect, useRef } from "react";
import { maxAskLength, sampleAsk } from "@/lib/quest";
import { useSpeech } from "@/lib/speech";

/** One large line to type the ask or say it. Enter or the arrow sends it; nothing else on the screen is a control. */
export function Composer({ value, onChange, onSubmit, hidden }: {
  value: string;
  onChange(value: string): void;
  onSubmit(value: string): void;
  hidden: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const spoken = useRef("");

  const { supported, listening, start, stop } = useSpeech({
    onText(text) {
      spoken.current = text;
      onChange(text.slice(0, maxAskLength));
    },
    onDone(text) {
      // Give a beat to correct a misheard word before the run starts.
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (spoken.current === text) onSubmit(text.slice(0, maxAskLength));
      }, 1300);
    },
  });

  useEffect(() => () => clearTimeout(timer.current), []);

  // Grow with the text, up to the space the screen can give it.
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);

  useEffect(() => {
    if (!hidden) input.current?.focus({ preventScroll: true });
  }, [hidden]);

  function send(event?: FormEvent) {
    event?.preventDefault();
    clearTimeout(timer.current);
    if (listening) stop();
    onSubmit(value.trim() || sampleAsk);
  }

  function keys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event);
  }

  const typed = value.trim().length > 0;

  return (
    <form className="composer" data-hidden={hidden} data-listening={listening} onSubmit={send}>
      <label className="sr-only" htmlFor="ask">What do you need?</label>
      <div className="composer-line">
        <textarea
          id="ask"
          name="ask"
          ref={input}
          rows={1}
          maxLength={maxAskLength}
          enterKeyHint="go"
          autoComplete="off"
          spellCheck={false}
          placeholder={listening ? "Listening" : sampleAsk}
          value={value}
          tabIndex={hidden ? -1 : 0}
          onKeyDown={keys}
          onChange={(event) => {
            clearTimeout(timer.current);
            spoken.current = "";
            onChange(event.target.value);
          }}
        />
        <div className="composer-actions">
          {supported && (
            <button
              className="orb"
              type="button"
              data-kind="mic"
              aria-label={listening ? "Stop listening" : "Speak your ask"}
              aria-pressed={listening}
              tabIndex={hidden ? -1 : 0}
              onClick={() => (listening ? stop() : start())}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
              </svg>
            </button>
          )}
          <button className="orb" type="submit" data-kind="go" data-ready={typed || !supported} aria-label="Start" tabIndex={hidden || (!typed && supported) ? -1 : 0}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </div>
    </form>
  );
}
