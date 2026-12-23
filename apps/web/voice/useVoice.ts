import { useEffect, useRef, useState } from "react";
import { useRecognitionOptions } from "./capabilities";
import { Capture, engine, failures, type CaptureState } from "./capture";
import { chooseVoice, summarize } from "./pronunciation";
import type { Event } from "../../server/genie/state";
const idle: CaptureState = { phase: "IDLE", text: "" };
type Panel = "capture" | "settings";
export function useVoice(scope: string, blocked: boolean, busy: boolean) {
  const [state, set] = useState(idle),
    [panel, open] = useState<Panel>(),
    [lang, language] = useState("en-IN"),
    [speed, rate] = useState(1),
    [auto, automatic] = useState(false),
    [mute, muted] = useState(false),
    [off, disable] = useState(false),
    [meter, metered] = useState(false),
    [uri, choose] = useState(""),
    [voices, list] = useState<SpeechSynthesisVoice[]>([]),
    [playing, mark] = useState<number>();
  const synth = window.speechSynthesis,
    canSpeak = !!synth && typeof SpeechSynthesisUtterance !== "undefined";
  const current = useRef<Capture | null>(null),
    generation = useRef(0),
    unlock = useRef<(() => void) | null>(null),
    speech = useRef<SpeechSynthesisUtterance | null>(null);
  const timer = useRef<number>(undefined);
  const options = useRecognitionOptions(panel === "capture", lang);
  const available = !!engine() && window.isSecureContext;
  const voice = chooseVoice(voices, uri, lang);
  const playbackLang = voice?.lang ?? (lang === "hi-IN" ? lang : "en-IN");
  const canMeter =
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof window.AudioContext === "function";
  function release() {
    unlock.current?.();
    unlock.current = null;
  }
  function silence() {
    generation.current++;
    current.current?.cancel();
    current.current = null;
    window.clearTimeout(timer.current);
    if (speech.current) {
      speech.current.onend = speech.current.onerror = null;
      speech.current = null;
      synth?.cancel();
    }
    mark(undefined);
    release();
  }
  function stop() {
    silence();
    set(idle);
  }
  function close() {
    stop();
    open(undefined);
  }
  function show(p: Panel) {
    stop();
    open(p);
  }
  useEffect(() => {
    if (!canSpeak) return;
    const load = () => list(synth.getVoices());
    load();
    synth.addEventListener("voiceschanged", load);
    return () => synth.removeEventListener("voiceschanged", load);
  }, [canSpeak, synth]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) close();
    };
    const exit = () => close();
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", exit);
    window.addEventListener("popstate", exit);
    close();
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", exit);
      window.removeEventListener("popstate", exit);
      silence();
    };
  }, [scope, blocked]);
  // No audio or identifiers cross tabs. Web Locks serializes capture and playback where supported.
  function exclusive(run: (id: number) => void) {
    const id = generation.current;
    const failed = () => {
      if (id === generation.current) {
        silence();
        set({ phase: "ERROR", text: "", error: failures.busy });
      }
    };
    if (!navigator.locks) {
      run(id);
      return;
    }
    void navigator.locks
      .request("twiggy-voice", { ifAvailable: true }, (lock) => {
        if (generation.current !== id) return;
        if (!lock || document.hidden) {
          failed();
          return;
        }
        return new Promise<void>((done) => {
          unlock.current = done;
          run(id);
        });
      })
      .catch(failed);
  }
  function listen(local = false) {
    const Engine = engine();
    if (
      !available ||
      !Engine ||
      busy ||
      blocked ||
      off ||
      document.hidden ||
      options.installing
    )
      return;
    stop();
    if (local && options.local !== "available") {
      set({ phase: "ERROR", text: "", error: failures["local-unavailable"] });
      return;
    }
    synth?.cancel();
    set({ phase: "REQUESTING_PERMISSION", text: "" });
    exclusive((id) => {
      if (generation.current !== id) return;
      const capture = new Capture(
        (next) => {
          if (generation.current === id) set(next);
        },
        () => {
          if (generation.current === id) release();
        },
      );
      current.current = capture;
      void capture.start(Engine, lang, meter && canMeter, local);
    });
  }
  function speak(events: Event[], revision: number) {
    if (!canSpeak || mute || off || blocked || document.hidden) return;
    close();
    exclusive((id) => {
      const end = (error = false) => {
        if (generation.current !== id) return;
        stop();
        if (error)
          set({
            phase: "ERROR",
            text: "",
            error:
              "Playback unavailable. Try a different browser voice or read the reply.",
          });
      };
      try {
        const u = new SpeechSynthesisUtterance(
          summarize(events, playbackLang.startsWith("hi")),
        );
        speech.current = u;
        u.lang = playbackLang;
        u.rate = speed;
        if (voice) u.voice = voice;
        u.onend = () => end();
        u.onerror = () => end(true);
        set({ phase: "SPEAKING", text: "" });
        mark(revision);
        timer.current = window.setTimeout(() => end(true), 60000);
        synth.speak(u);
      } catch {
        end(true);
      }
    });
  }
  function begin(fromVoice: boolean) {
    close();
    const key = generation.current;
    if (fromVoice) set({ phase: "SUBMITTING", text: "" });
    return {
      processing: () => {
        if (key === generation.current && fromVoice)
          set({ phase: "PROCESSING", text: "" });
      },
      done: (events: Event[] | undefined, revision: number) => {
        if (key !== generation.current) return;
        set(idle);
        if (events && auto && !mute && !off) speak(events, revision);
      },
    };
  }
  return {
    state,
    panel,
    lang,
    options,
    language: (value: string) => {
      stop();
      language(value);
    },
    dictation: () => {
      stop();
      set({ phase: "REVIEWING", text: "", dictation: true });
    },
    speed,
    rate,
    auto,
    automatic,
    mute,
    muted,
    off,
    disable,
    meter,
    metered,
    uri,
    choose,
    voices,
    voice,
    available,
    canSpeak,
    canMeter,
    playing,
    close,
    show,
    listen,
    finish: () => current.current?.stop(),
    stop,
    speak,
    begin,
    edit: (text: string) =>
      set((prev) => ({ ...prev, text, phase: "REVIEWING" })),
  };
}
export type Voice = ReturnType<typeof useVoice>;
