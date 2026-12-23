import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Mic,
  Settings2,
  Square,
  RotateCcw,
  X,
  Keyboard,
  ArrowUp,
  AudioLines,
  Volume2,
  VolumeX,
  ShieldCheck,
} from "lucide-react";
import {
  affirmative,
  cancelIntent,
  type VoiceReview,
} from "@twiggy/contracts/options";
import type { Card, Event } from "../../server/genie/state";
import { Mascot } from "../Brand";
import { money } from "../format";
import { languages } from "./capture";
import type { Voice } from "./useVoice";
import "./voice.css";

export function VoiceButtons({ v, disabled }: { v: Voice; disabled: boolean }) {
  return (
    <div className="voice-buttons">
      <button
        className="voice-settings"
        aria-label="Voice settings"
        title="Voice settings"
        disabled={disabled}
        onClick={() => v.show("settings")}
      >
        <Settings2 />
      </button>
      {!v.off && (
        <button
          className="voice-mic"
          aria-label="Open voice input"
          title="Speak to Genie"
          disabled={disabled}
          onClick={() => v.show("capture")}
        >
          <Mic />
        </button>
      )}
    </div>
  );
}
export function ReadReply({
  disabled,
  v,
  events,
  revision,
}: {
  disabled: boolean;
  v: Voice;
  events: Event[];
  revision: number;
}) {
  const playing = v.playing === revision;
  const [played, remember] = useState(false);
  if (!v.canSpeak || v.off || v.mute) return null;
  const label = playing
    ? "Stop speaking"
    : played
      ? "Replay response"
      : "Listen to response";
  return (
    <button
      className="read-reply"
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={() => {
        if (playing) v.stop();
        else {
          remember(true);
          v.speak(events, revision);
        }
      }}
    >
      {playing ? <Square fill="currentColor" /> : <Volume2 />}
    </button>
  );
}
function Settings({ v }: { v: Voice }) {
  const fallback =
    v.voices.length > 0 &&
    (!v.voice ||
      (!v.uri && v.lang.slice(0, 2) !== v.voice.lang.slice(0, 2)) ||
      (v.uri && v.uri !== v.voice.voiceURI));
  return (
    <div className="voice-options">
      <label>
        <Keyboard />
        Text only
        <input
          type="checkbox"
          checked={v.off}
          onChange={(e) => {
            v.disable(e.target.checked);
            v.automatic(false);
            v.stop();
          }}
        />
      </label>
      {!v.off && (
        <>
          <Language v={v} />
          {v.canMeter && v.available && (
            <label>
              <AudioLines />
              Live microphone level
              <input
                type="checkbox"
                checked={v.meter}
                onChange={(e) => v.metered(e.target.checked)}
              />
            </label>
          )}
          {v.meter && (
            <small>
              Uses microphone access during listening. Your browser may also
              open its own input.
            </small>
          )}
          {v.canSpeak ? (
            <>
              <label>
                <VolumeX />
                Mute speech
                <input
                  type="checkbox"
                  checked={v.mute}
                  onChange={(e) => {
                    v.muted(e.target.checked);
                    v.stop();
                  }}
                />
              </label>
              <label>
                <Volume2 />
                Read new replies aloud
                <input
                  type="checkbox"
                  disabled={v.mute}
                  checked={v.auto}
                  onChange={(e) => v.automatic(e.target.checked)}
                />
              </label>
              <small>
                Only new replies. Device voices may use an online service.
                Private addresses and order codes are excluded.
              </small>
              {v.voices.length ? (
                <label>
                  Playback voice
                  <select
                    value={v.uri === v.voice?.voiceURI ? v.uri : ""}
                    onChange={(e) => v.choose(e.target.value)}
                  >
                    <option value="">
                      Automatic {v.voice ? "· " + v.voice.name : ""}
                    </option>
                    {v.voices.map((o, i) => (
                      <option key={i} value={o.voiceURI}>
                        {o.name} · {o.lang}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <small>
                  Waiting for device voices. Playback uses the browser default.
                </small>
              )}
              {fallback && (
                <small role="status">
                  Requested voice unavailable. Using{" "}
                  {v.voice?.name ?? "the browser default"} with an English
                  summary.
                </small>
              )}
              <label>
                Speed · {v.speed.toFixed(2)}×
                <input
                  type="range"
                  min=".75"
                  max="1.5"
                  step=".05"
                  value={v.speed}
                  onChange={(e) => v.rate(+e.target.value)}
                />
              </label>
            </>
          ) : (
            <p>
              Spoken replies are unavailable in this browser. Read Genie’s
              replies in chat.
            </p>
          )}
        </>
      )}
      <button className="primary" onClick={v.close}>
        Done
      </button>
    </div>
  );
}
function Language({ v }: { v: Voice }) {
  return (
    <label className="voice-lang">
      Recognition language
      <select
        value={v.lang}
        onChange={(e) => {
          v.language(e.target.value);
          v.choose("");
        }}
      >
        {Object.entries(languages).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
function DictationButton({ v }: { v: Voice }) {
  return (
    <button type="button" className="v-dictate" onClick={v.dictation}>
      <Keyboard />
      {isMac() ? "Use Mac Dictation" : "Use device dictation"}
    </button>
  );
}
function isMac() {
  return /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;
}
function InputOptions({ v }: { v: Voice }) {
  const {
    brave,
    browser,
    local,
    permission,
    canInstall,
    installing,
    install,
    notice,
    recheck,
  } = v.options;
  const { reason, error, audioStarted } = v.state;
  const blocked = permission === "denied",
    unsupported = browser === "unavailable" && local !== "available";
  const manual = brave || !!error || blocked || unsupported;
  const message = blocked
    ? "Microphone permission is blocked. Allow the microphone for this site and browser in system privacy settings, then check again."
    : unsupported
      ? "This language is unavailable for browser speech. Choose another language or use device dictation."
      : reason === "network" && brave
        ? (audioStarted
            ? "Audio capture started, but Brave couldn’t connect to its speech service."
            : "Brave couldn’t connect to its speech service.") +
          " Try device dictation or open Twiggy in Chrome."
        : error;
  return (
    <>
      {message ? (
        <p className="v-error" role="alert">
          {message}
        </p>
      ) : brave && local !== "available" ? (
        <p>
          Brave may start the microphone without returning text. Try device
          dictation or use Chrome for browser speech.
        </p>
      ) : (
        <p>
          Choose the language closest to how you’ll speak. Other Indian
          languages are experimental.
        </p>
      )}
      <Language v={v} />
      {manual && <DictationButton v={v} />}
      {local === "available" && !blocked && (
        <button className="primary" onClick={() => v.listen(true)}>
          <Mic />
          Listen on device · {v.lang}
        </button>
      )}
      {!blocked && !unsupported && (
        <>
          <div className="v-privacy">
            <ShieldCheck />
            <small>
              Browser speech may send audio to a speech service. Twiggy never
              receives audio. Only text you send joins the chat.
            </small>
          </div>
          <button
            className={
              local === "available" || brave ? "v-secondary" : "primary"
            }
            disabled={installing}
            onClick={() => v.listen(false)}
          >
            <Mic />
            {v.state.local && error
              ? "Use browser speech"
              : error
                ? "Try again"
                : "Start listening"}
          </button>
        </>
      )}
      {local === "downloadable" && canInstall && (
        <button
          className="v-pack"
          disabled={installing}
          onClick={() => void install()}
        >
          {installing
            ? "Setting up language pack…"
            : "Install on-device speech · " + v.lang}
        </button>
      )}
      {local === "downloading" && (
        <small>Language pack download in progress.</small>
      )}
      {notice && <small role="status">{notice}</small>}
      {(notice || blocked || local === "downloading") && (
        <button onClick={recheck}>Check again</button>
      )}
      {local === "unavailable" && (
        <small>No on-device recognition for {v.lang} in this browser.</small>
      )}
    </>
  );
}
function Wave({ v }: { v: Voice }) {
  const reduce = useReducedMotion();
  const level = v.state.level;
  return (
    <div className="v-wave" aria-hidden="true">
      {Array.from({ length: 17 }, (_, i) => (
        <motion.i
          key={i}
          animate={
            level !== undefined
              ? { scaleY: 0.15 + level * (1 - Math.abs(i - 8) / 11) }
              : reduce
                ? { scaleY: 0.4 }
                : { scaleY: [0.15, 0.55, 0.15] }
          }
          transition={
            level !== undefined
              ? { duration: 0.065 }
              : { repeat: Infinity, duration: 1.25, delay: i * 0.065 }
          }
        />
      ))}
    </div>
  );
}
type Props = {
  v: Voice;
  card?: Card;
  ready: boolean;
  order?: string;
  restaurant?: string;
  send: (s: string, review: VoiceReview) => void;
};
export function VoicePanel({ v, card, ready, order, restaurant, send }: Props) {
  const ref = useRef<HTMLDialogElement>(null),
    submitted = useRef(false);
  const { phase, text, error } = v.state;
  const active = [
      "REQUESTING_PERMISSION",
      "LISTENING",
      "TRANSCRIBING",
    ].includes(phase),
    review = phase === "REVIEWING",
    settings = v.panel === "settings";
  const [now, tick] = useState(Date.now);
  useLayoutEffect(() => {
    if (!v.panel) return;
    const origin = document.activeElement;
    const el = ref.current!;
    el.showModal();
    submitted.current = false;
    return () => {
      el.close();
      if (origin instanceof HTMLElement && origin.isConnected)
        origin.focus({ preventScroll: true });
    };
  }, [v.panel]);
  useEffect(() => {
    if (!review || !card) return;
    tick(Date.now());
    const t = setInterval(() => tick(Date.now()), 500);
    return () => clearInterval(t);
  }, [review, card]);
  if (!v.panel) return null;
  const approve = affirmative(text),
    cancel = cancelIntent(text);
  const authorized = card && ready && Date.parse(card.expires_at) > now;
  const unavailable = !v.available && !review;
  const title = settings
    ? "Voice settings"
    : unavailable
      ? "Voice input unavailable"
      : phase === "LISTENING"
        ? "I’m listening"
        : phase === "TRANSCRIBING"
          ? "Finishing up…"
          : phase === "REQUESTING_PERMISSION"
            ? "Waiting for microphone"
            : review
              ? v.state.dictation
                ? "Dictate or type"
                : "Check what I heard"
              : error
                ? "Let’s try again"
                : "Talk to Genie";
  const label =
    approve && card
      ? (card.stage === 2
          ? "Confirm again"
          : card.requires_second_confirmation
            ? "Approve step 1"
            : "Confirm order") +
        " · " +
        money(card.total_inr)
      : cancel && order
        ? "Cancel this order"
        : "Send transcript";
  function submit() {
    if (
      submitted.current ||
      !review ||
      !text.trim() ||
      text.length > 700 ||
      document.hidden
    )
      return;
    if (
      approve &&
      card &&
      (!authorized || Date.parse(card.expires_at) <= Date.now())
    )
      return;
    submitted.current = true;
    send(
      text,
      approve && card
        ? { action: "approve", renderId: card.renderId, stage: card.stage }
        : cancel && order
          ? { action: "cancel", orderId: order }
          : { action: "message" },
    );
  }
  return (
    <dialog
      ref={ref}
      className="voice-sheet"
      aria-labelledby="voice-heading"
      onCancel={(e) => {
        e.preventDefault();
        v.close();
      }}
    >
      <div className="voice-top">
        <span>
          <AudioLines /> Voice Genie
        </span>
        <button aria-label="Close voice panel" onClick={v.close}>
          <X />
        </button>
      </div>
      <div className="voice-inner">
        {!settings && (
          <div
            className={"voice-face " + (phase === "LISTENING" ? "on" : "")}
            aria-hidden="true"
          >
            <Mascot
              mood={
                error
                  ? "error"
                  : active
                    ? "listening"
                    : review
                      ? "presenting"
                      : "idle"
              }
            />
          </div>
        )}
        <h2 id="voice-heading" aria-live="polite">
          {title}
        </h2>
        {settings ? (
          <Settings v={v} />
        ) : unavailable ? (
          <>
            <p>
              Speech recognition isn’t available here. Use your keyboard or try
              a supported browser on a secure connection.
            </p>
            <DictationButton v={v} />
          </>
        ) : review ? (
          <>
            {v.state.dictation && (
              <small>
                {isMac()
                  ? "Click the field, then use your Mac’s Dictation shortcut or Edit → Start Dictation. Enable it in System Settings → Keyboard."
                  : "Focus the field and use your keyboard’s dictation control."}{" "}
                Stop dictation before reviewing. Your device’s privacy settings
                apply.
              </small>
            )}
            <label className="v-edit">
              Edit transcript
              <textarea
                rows={3}
                value={text}
                onChange={(e) => v.edit(e.target.value)}
                autoFocus
              />
            </label>
            <small>
              Check “no”, allergies, portions and amounts before sending.
            </small>
            {text.length > 700 && (
              <p role="alert">Please shorten this to 700 characters.</p>
            )}
            {approve && card && (
              <div className="v-decision">
                <b>
                  {card.stage === 2
                    ? "Step 2 of 2 · Final approval"
                    : card.requires_second_confirmation
                      ? "Step 1 of 2 · Review"
                      : "Review your order"}
                </b>
                <p>
                  {card.items
                    .map((i) => i.quantity + " × " + i.name)
                    .join(", ")}
                </p>
                <strong>{money(card.total_inr)}</strong> · {card.address.city}
                <small>
                  {authorized
                    ? "No order placed yet. Confirm only if this bill is correct."
                    : "This review is no longer active. Request a new bill."}
                </small>
              </div>
            )}
            {cancel && order && (
              <div className="v-decision">
                Cancel your active order{" "}
                {restaurant ? "from " + restaurant : "in this conversation"}?
              </div>
            )}
            <button
              className="primary"
              disabled={
                !text.trim() ||
                text.length > 700 ||
                !!(approve && card && !authorized)
              }
              onClick={submit}
            >
              {approve || cancel ? <ShieldCheck /> : <ArrowUp />}
              {label}
            </button>
            <div className="v-pair">
              <button onClick={v.close}>Discard</button>
              {!v.state.dictation && (
                <button onClick={() => v.listen(!!v.state.local)}>
                  <RotateCcw />
                  Record again
                </button>
              )}
            </div>
          </>
        ) : active ? (
          <>
            {phase === "LISTENING" && (
              <>
                <div className="v-indicator">
                  <i />{" "}
                  {v.state.local
                    ? "Microphone on · On device"
                    : "Microphone on"}
                </div>
                <Wave v={v} />
                <small>
                  {v.state.level === undefined
                    ? "Listening animation"
                    : "Live microphone level"}
                </small>
              </>
            )}
            <p className="v-transcript" aria-live="off">
              {text || "Speak naturally. You can edit before sending."}
            </p>
            {phase === "LISTENING" && (
              <button className="primary" onClick={v.finish}>
                <Square fill="currentColor" />
                Stop listening
              </button>
            )}
            <button onClick={v.close}>Cancel recording</button>
          </>
        ) : (
          <InputOptions v={v} />
        )}
        {!settings && !active && !review && (
          <button onClick={v.close}>
            <Keyboard />
            Use keyboard
          </button>
        )}
      </div>
    </dialog>
  );
}
