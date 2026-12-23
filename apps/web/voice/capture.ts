export type Phase =
  | "IDLE"
  | "REQUESTING_PERMISSION"
  | "LISTENING"
  | "TRANSCRIBING"
  | "REVIEWING"
  | "SUBMITTING"
  | "PROCESSING"
  | "SPEAKING"
  | "ERROR";
type Results = ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
export interface Recognition {
  lang: string;
  processLocally?: boolean;
  onaudiostart?: (() => void) | null;
  onaudioend?: (() => void) | null;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onspeechend: (() => void) | null;
  onresult: ((event: { results: Results }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
}
type LanguageQuery = { langs: string[]; processLocally: boolean };
export type Engine = {
  new (): Recognition;
  available?: (query: LanguageQuery) => Promise<string>;
  install?: (query: LanguageQuery) => Promise<boolean>;
};
export const engine = () => {
  const w = window as Window & {
    SpeechRecognition?: Engine;
    webkitSpeechRecognition?: Engine;
  };
  const C =
    typeof w.SpeechRecognition === "function"
      ? w.SpeechRecognition
      : w.webkitSpeechRecognition;
  return typeof C === "function" && C.prototype ? C : undefined;
};
export const languages = {
  "en-IN": "English • India",
  "hi-IN": "हिन्दी • India",
  "mr-IN": "Marathi",
  "ta-IN": "Tamil",
  "te-IN": "Telugu",
  "kn-IN": "Kannada",
};
export const failures: Record<string, string> = {
  "not-allowed":
    "Microphone access was blocked. Allow it in site settings and your device’s privacy settings, then try again.",
  "service-not-allowed":
    "Your browser blocked the recognition service. Try on-device recognition, system dictation or Chrome.",
  "no-speech": "I didn’t catch that. Try again closer to the microphone.",
  "audio-capture":
    "Couldn’t capture audio. Select a working microphone in System Settings and close other apps using it.",
  aborted: "Listening was interrupted. Try again when you’re ready.",
  network:
    "The browser couldn’t connect to its recognition service. Check your connection, use system dictation or try Chrome.",
  timeout: "Listening timed out. Try a shorter request.",
  "language-not-supported":
    "This language isn’t available here. Try another language or type instead.",
  offline:
    "You’re offline. Reconnect for browser speech or try installed on-device recognition.",
  service:
    "Speech recognition couldn’t start in this browser. Try system dictation or another browser.",
  "local-unavailable":
    "On-device recognition is unavailable for this language. Check the language pack or choose another language.",
  "local-network":
    "On-device recognition failed. Check your browser’s language pack. No online retry was made.",
  "no-device":
    "No microphone was found. Connect an input device and select it in sound settings.",
  busy: "Another Twiggy tab is using voice. Stop it there first.",
};
export function readResults(results: Results) {
  const parts = Array.from(results);
  // The API reports a complete snapshot, including replacements for earlier interim hypotheses.
  return {
    text: parts
      .map((r) => r[0].transcript.trim())
      .filter(Boolean)
      .join(" "),
    final: parts.length > 0 && parts.every((r) => r.isFinal),
  };
}
export type CaptureState = {
  phase: Phase;
  text: string;
  error?: string;
  level?: number;
  reason?: string;
  audioStarted?: boolean;
  local?: boolean;
  dictation?: boolean;
};
export class Capture {
  private dead = false;
  private heardAudio = false;
  private local = false;
  private ending = false;
  private timer?: number;
  private stream?: MediaStream;
  private audio?: AudioContext;
  private frame?: number;
  private latest = { text: "", final: false };
  private recognizer?: Recognition;
  constructor(
    private update: (value: CaptureState) => void,
    private release: () => void,
  ) {}
  private publish(phase: Phase, error?: string, level?: number) {
    if (!this.dead)
      this.update({
        phase,
        text: this.latest.text,
        error,
        level,
        local: this.local,
      });
  }
  private deadline(ms: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.fail("timeout"), ms);
  }
  private stopAudio() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.stream = undefined;
    void this.audio?.close().catch(() => {});
    this.audio = undefined;
  }
  cancel(abort = true) {
    if (this.dead) return;
    this.dead = true;
    window.clearTimeout(this.timer);
    const r = this.recognizer;
    if (r) {
      r.onaudiostart = r.onaudioend = null;
      r.onstart = r.onend = r.onresult = r.onerror = r.onspeechend = null;
      if (abort)
        try {
          r.abort();
        } catch {
          /* Session already ended. */
        }
    }
    this.stopAudio();
    this.release();
  }
  private fail(reason: string) {
    if (this.dead) return;
    this.latest = { text: "", final: false };
    this.cancel();
    if (reason === "network") {
      if (this.local) reason = "local-network";
      else if (navigator.onLine === false) reason = "offline";
    }
    this.update({
      phase: "ERROR",
      text: "",
      reason,
      audioStarted: this.heardAudio,
      local: this.local,
      error: Object.hasOwn(failures, reason)
        ? failures[reason]
        : failures.service,
    });
  }
  stop() {
    if (this.dead || this.ending || !this.recognizer) return;
    this.ending = true;
    this.publish("TRANSCRIBING");
    this.deadline(5500);
    try {
      this.recognizer.stop();
    } catch {
      this.fail("aborted");
    }
    this.stopAudio();
  }
  private async meter() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (this.dead) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (!track) throw Error();
    track.onended = () => {
      if (!this.ending) this.fail("audio-capture");
    };
    try {
      const ctx = (this.audio = new AudioContext()),
        node = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(node);
      node.fftSize = 512;
      const samples = new Uint8Array(node.fftSize);
      let prev = 0;
      const draw = (now: number) => {
        if (this.dead || this.ending) return;
        if (now - prev > 70 && ctx.state === "running" && this.started) {
          node.getByteTimeDomainData(samples);
          const rms =
            Math.sqrt(
              samples.reduce((s, n) => s + (n - 128) ** 2, 0) / samples.length,
            ) / 128;
          this.publish("LISTENING", undefined, Math.min(1, rms * 6));
          prev = now;
        }
        this.frame = requestAnimationFrame(draw);
      };
      this.frame = requestAnimationFrame(draw);
    } catch {
      /* A pulse is used if no analyser is available. */
    }
    return track;
  }
  private started = false;
  async start(ctor: Engine, lang: string, meter: boolean, local = false) {
    this.local = local;
    this.publish("REQUESTING_PERMISSION");
    this.deadline(15000);
    let openingAudio = false;
    try {
      const r = (this.recognizer = new ctor());
      r.lang = lang;
      if (local) {
        if (!("processLocally" in r)) return this.fail("local-unavailable");
        r.processLocally = true;
        if (!r.processLocally) return this.fail("local-unavailable");
      }
      r.onaudiostart = () => {
        this.heardAudio = true;
      };
      r.onaudioend = () => {
        this.stopAudio();
      };
      r.continuous = false;
      r.interimResults = true;
      r.maxAlternatives = 1;
      r.onstart = () => {
        if (this.dead || this.ending) return;
        this.started = true;
        this.publish("LISTENING");
        this.deadline(30000);
      };
      r.onresult = (e) => {
        if (this.dead) return;
        this.latest = readResults(e.results);
        this.publish(this.ending ? "TRANSCRIBING" : "LISTENING");
        if (this.latest.final) this.stop();
      };
      r.onspeechend = () => this.stop();
      r.onerror = (e) => this.fail(e.error);
      r.onend = () => {
        if (this.dead) return;
        if (!this.latest.final || !this.latest.text)
          return this.fail("no-speech");
        this.stopAudio();
        this.publish("REVIEWING");
        this.cancel(false);
      };
      openingAudio = meter;
      const track = meter ? await this.meter() : undefined;
      openingAudio = false;
      if (!this.dead) {
        if (track) r.start(track);
        else r.start();
      }
    } catch (e) {
      const code = e instanceof Error ? e.name : "";
      switch (code) {
        case "SecurityError":
        case "NotAllowedError":
          this.fail("not-allowed");
          break;
        case "NotFoundError":
        case "DevicesNotFoundError":
          this.fail("no-device");
          break;
        case "NotReadableError":
        case "TrackStartError":
          this.fail("audio-capture");
          break;
        case "NetworkError":
          this.fail("network");
          break;
        case "AbortError":
          this.fail("aborted");
          break;
        case "NotSupportedError":
          this.fail(local ? "local-unavailable" : "language-not-supported");
          break;
        default:
          this.fail(openingAudio ? "audio-capture" : "service");
      }
    }
  }
}
