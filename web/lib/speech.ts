"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;

function constructor(): RecognitionConstructor | undefined {
  const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

/**
 * Speaks the ask with the browser's Web Speech API. `supported` is false until the page has mounted
 * and stays false where the browser has no recogniser, so the mic can be hidden rather than broken.
 */
export function useSpeech(handlers: { onText(text: string): void; onDone(text: string): void }) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    setSupported(Boolean(constructor()));
    return () => recognition.current?.abort();
  }, []);

  const stop = useCallback(() => recognition.current?.stop(), []);

  const start = useCallback(() => {
    const Recogniser = constructor();
    if (!Recogniser || recognition.current) return;
    const next = new Recogniser();
    next.lang = navigator.language || "en-CA";
    next.interimResults = true;
    next.continuous = false;
    next.maxAlternatives = 1;
    let heard = "";
    next.onresult = (event) => {
      let text = "";
      for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript;
      heard = text.trim();
      latest.current.onText(heard);
    };
    next.onerror = () => {
      heard = "";
    };
    next.onend = () => {
      recognition.current = null;
      setListening(false);
      if (heard) latest.current.onDone(heard);
    };
    recognition.current = next;
    try {
      next.start();
      setListening(true);
    } catch {
      recognition.current = null;
      setListening(false);
    }
  }, []);

  return { supported, listening, start, stop };
}
