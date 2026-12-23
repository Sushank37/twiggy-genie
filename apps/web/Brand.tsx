import { money } from "./format";
import { dishFamily } from "@twiggy/contracts/options";
import { useId, useState } from "react";
import {
  Check,
  Store,
  ReceiptText,
  PackageCheck,
  CookingPot,
  PackageX,
} from "lucide-react";
export function Brand() {
  return (
    <div className="brand">
      <img src="/twiggy.svg" width="35" height="35" alt="" />
      twiggy
    </div>
  );
}
export type Mood =
  | "idle"
  | "listening"
  | "thinking"
  | "searching"
  | "presenting"
  | "success"
  | "error";
export function Mascot({ mood = "idle" }: { mood?: Mood }) {
  const id = useId(),
    happy = mood === "presenting" || mood === "success";
  return (
    <svg
      aria-label={"Genie · " + mood}
      role="img"
      className={"mascot " + mood}
      viewBox="0 0 160 130"
    >
      <defs>
        <radialGradient id={id} cx=".33" cy=".22" r=".8">
          <stop stopColor="#ffad50" />
          <stop offset=".55" stopColor="#ff7a27" />
          <stop offset="1" stopColor="#ef4710" />
        </radialGradient>
      </defs>
      <ellipse cx="80" cy="120" rx="34" ry="4" fill="#cb5e20" opacity=".13" />
      <g className="float">
        <path
          d="M52 41C42 37 39 27 45 21Q51 15 61 18C67 2 87 4 94 15C112 8 123 30 108 40L106 53H53Z"
          fill="#fffaf0"
          stroke="#bc5b22"
          strokeWidth="2.5"
        />
        <path
          d="M65 38l-3-9m30 9 3-10"
          fill="none"
          stroke="#f4c193"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M33 78Q15 64 12 78Q14 95 33 94 M126 84Q148 54 150 73T123 99"
          fill="#ff7925"
          stroke="#ec5916"
          strokeWidth="2"
        />
        <path
          d="M38 100C16 76 36 42 72 39C108 35 135 55 129 85Q126 104 106 108Q94 110 87 115Q79 114 82 106C66 113 48 110 38 100Z"
          fill={"url(#" + id + ")"}
        />
        <path
          d="M44 63Q49 54 60 52"
          fill="none"
          stroke="#ffe0a0"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <g className="eyes" fill="#34231c">
          {[62, 99].map((x) => (
            <g key={x} transform={"translate(" + x + " 74)"}>
              {happy ? (
                <path
                  d="M-6 2Q0-9 6 2"
                  fill="none"
                  stroke="#34231c"
                  strokeLinecap="round"
                  strokeWidth="4"
                />
              ) : (
                <>
                  <ellipse rx="5.8" ry={mood === "listening" ? 11 : 8.6} />
                  <circle cx="-1" cy="-3" r="2" fill="white" />
                </>
              )}
            </g>
          ))}
        </g>
        <g fill="#ec4420" opacity=".58">
          <ellipse cx="50" cy="85" rx="7" ry="3.5" />
          <ellipse cx="110" cy="85" rx="7" ry="3.5" />
        </g>
        <path
          d={
            mood === "error"
              ? "M74 90Q80 83 86 90"
              : mood === "thinking"
                ? "M77 87h6"
                : "M72 84Q80 96 88 84"
          }
          fill="none"
          stroke="#392217"
          strokeWidth="3.7"
          strokeLinecap="round"
        />
        <path
          fill="#ffac17"
          d="M135 22q1 13 13 15-12 1-13 15-2-14-14-15 12-2 14-15M22 34q0 9 9 10-9 1-9 10-1-9-10-10 9-1 10-10"
        />
        {mood === "success" && (
          <Check x={104} y={82} color="white" strokeWidth={4} />
        )}
      </g>
    </svg>
  );
}
export function Milestone({ status }: { status: string }) {
  const Icon =
    {
      PLACED: ReceiptText,
      ACCEPTED: Store,
      PREPARING: CookingPot,
      DELIVERED: PackageCheck,
      CANCELLED: PackageX,
    }[status] ?? CookingPot;
  return (
    <div className="milestone" key={status}>
      <svg viewBox="0 0 160 82" aria-hidden="true">
        <path
          fill="currentColor"
          opacity=".1"
          d="M30 70C0 15 74 0 103 7S165 59 128 70Z"
        />
        <path
          d="M24 70h115M14 70h4m128 0h5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M39 18q0 10 9 10-9 0-9 10 0-10-9-10 9 0 9-10m83 18q0 7 7 7-7 0-7 7 0-7-7-7 7 0 7-7"
          fill="currentColor"
        />
        {status === "OUT_FOR_DELIVERY" ? (
          <g
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          >
            <circle cx="57" cy="59" r="10" />
            <circle cx="106" cy="59" r="10" />
            <path d="M42 56Q44 39 58 39H72L79 52H88L94 39L90 22H83M93 28L103 23V33L93 31M70 58H90L96 48Q104 39 116 49M61 35H75M36 42H27M40 34H32" />
            <rect x="44" y="18" width="21" height="17" rx="3" />
            <path d="M45 24H64" />
          </g>
        ) : (
          <Icon x="53" y="14" size={54} strokeWidth={1.6} />
        )}
      </svg>
    </div>
  );
}
export function FoodImage({
  name,
  priority = false,
}: {
  name: string;
  priority?: boolean;
}) {
  const slug = dishFamily(name).replaceAll(" ", "-");
  const [failed, set] = useState("");
  return failed === slug ? (
    <span className="photo fallback" role="img" aria-label={name}>
      <Mascot />
    </span>
  ) : (
    <img
      className="photo"
      loading={priority ? "eager" : "lazy"}
      width={498}
      height={240}
      alt={name + " · illustrative image"}
      src={"/food/" + encodeURIComponent(slug) + ".webp"}
      onError={() => set(slug)}
    />
  );
}
export function BudgetIndicator({
  total,
  cap,
  preferred,
}: {
  preferred?: number;
  total: number;
  cap: number;
}) {
  return (
    <div
      className={
        "budget" +
        (preferred !== undefined && total > preferred
          ? " above"
          : preferred !== undefined && total >= 0.8 * preferred
            ? " near"
            : "")
      }
    >
      <progress
        aria-label="Budget used"
        max={(preferred ?? cap) || 1}
        value={Math.min(total, preferred ?? cap)}
      />
      <small>
        {preferred === undefined ? (
          money(cap - total) + " remaining · " + money(cap) + " limit"
        ) : (
          <span role="status">
            {money(total)} spent ·{" "}
            {total > preferred
              ? money(total - preferred) +
                " over your preferred budget of " +
                money(preferred)
              : total === preferred
                ? "Preferred budget reached"
                : money(preferred - total) +
                  " remaining of " +
                  money(preferred) +
                  " preferred budget"}
          </span>
        )}
      </small>
    </div>
  );
}
export function LoadingState() {
  return (
    <div role="status" className="skeleton">
      <span className="sr-only">Loading meals</span>
      <div />
      <div />
      <div />
    </div>
  );
}
