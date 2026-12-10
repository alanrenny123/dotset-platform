"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { CSSProperties, ReactNode } from "react";

/**
 * Small looping scenes for the six capability cards, in the spirit of the
 * Wobblebox / Physics Playground feature vignettes: candy chips on a dotted
 * tint stage, gently bobbing, stacking, pulsing and popping forever.
 *
 * Everything is CSS-transform only (Framer Motion), pauses for
 * `prefers-reduced-motion`, and is purely decorative — the card heading and
 * body carry the real information.
 */

export type VignetteKind =
  | "pr"
  | "tracker"
  | "radar"
  | "reports"
  | "queue"
  | "spotcheck";

const CHIP =
  "absolute inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-ink px-2.5 py-1 font-mono text-[10px] font-bold leading-none text-ink shadow-[2px_2px_0_#1a1714] sm:text-[11px]";

function Chip({
  children,
  className = "",
  style,
  delay = 0,
  duration = 4.2,
  lift = 7,
  tilt = 2,
  reduce,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  delay?: number;
  duration?: number;
  lift?: number;
  tilt?: number;
  reduce: boolean;
}) {
  return (
    <motion.span
      className={`${CHIP} ${className}`}
      style={style}
      initial={false}
      animate={
        reduce
          ? undefined
          : { y: [0, -lift, 0], rotate: [-tilt, tilt, -tilt] }
      }
      transition={{ duration, repeat: Infinity, ease: "easeInOut", delay }}
    >
      {children}
    </motion.span>
  );
}

/* --------------------------------------------------------------- 1 · PR */

function PrScene({ reduce }: { reduce: boolean }) {
  return (
    <>
      <Chip
        reduce={reduce}
        style={{ left: "7%", top: "17%" }}
        delay={0.2}
        className="bg-butter"
        lift={9}
      >
        +4 EXP
      </Chip>
      <Chip
        reduce={reduce}
        style={{ right: "7%", top: "21%" }}
        delay={1.1}
        className="bg-grape-tint"
        tilt={-3}
      >
        DE3
      </Chip>

      <div className="absolute inset-0 flex items-center justify-center">
        <motion.div
          className="flex items-center gap-2.5 rounded-xl border-2 border-ink bg-card px-3.5 py-2.5 shadow-[3px_3px_0_#1a1714]"
          initial={false}
          animate={reduce ? undefined : { y: [0, -6, 0], rotate: [-1.5, 1.5, -1.5] }}
          transition={{ duration: 4.6, repeat: Infinity, ease: "easeInOut" }}
        >
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-ink bg-mint text-[11px] font-black text-ink">
            ✓
          </span>
          <span>
            <span className="block font-mono text-[9px] uppercase tracking-[0.12em] text-ink-soft">
              Pull request
            </span>
            <span className="block font-display text-sm font-extrabold leading-tight">
              #116 merged
            </span>
          </span>
        </motion.div>
      </div>
    </>
  );
}

/* --------------------------------------------------------- 2 · Tracker */

const TRACKER_BLOCKS = [
  { label: "W1 9/9", tone: "bg-mint" },
  { label: "W2 7/7", tone: "bg-sky-500" },
  { label: "P0.4", tone: "bg-butter" },
];

function TrackerScene({ reduce }: { reduce: boolean }) {
  return (
    <>
      {TRACKER_BLOCKS.map((block, i) => (
        <motion.div
          key={block.label}
          className="absolute left-[10%] flex h-8 w-[132px] items-center gap-2 rounded-lg border-2 border-ink bg-card px-2.5 shadow-[2px_2px_0_#1a1714]"
          style={{ bottom: 16 + i * 40 }}
          initial={false}
          animate={
            reduce
              ? undefined
              : { y: [-20, 0, 0], opacity: [0, 1, 1] }
          }
          transition={{
            duration: 3.4,
            times: [0, 0.14, 1],
            repeat: Infinity,
            repeatDelay: 1.4,
            delay: 0.15 + i * 0.18,
            ease: "easeOut",
          }}
        >
          <span className={`h-3.5 w-3.5 rounded-sm border-2 border-ink ${block.tone}`} />
          <span className="font-mono text-[11px] font-bold leading-none">{block.label}</span>
          <span className="ml-auto text-[10px] font-bold text-emerald-600">✓</span>
        </motion.div>
      ))}

      <span className="absolute right-[8%] top-[16%] rotate-6 rounded-full border-2 border-ink bg-sky-tint px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.1em] shadow-[2px_2px_0_#1a1714]">
        snap
      </span>
    </>
  );
}

/* ----------------------------------------------------------- 3 · Radar */

const RADAR_PILLS = [
  { label: "Active", tone: "bg-mint-tint", style: { right: "6%", top: "17%" }, delay: 0.1 },
  { label: "Slowing", tone: "bg-butter-tint", style: { left: "5%", top: "44%" }, delay: 0.9 },
  { label: "At-Risk", tone: "bg-tomato-tint", style: { right: "8%", bottom: "15%" }, delay: 1.7 },
];

function RadarScene({ reduce }: { reduce: boolean }) {
  const rings = ["h-10 w-10", "h-16 w-16", "h-24 w-24"];
  return (
    <>
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="relative flex h-24 w-24 items-center justify-center">
          {rings.map((size, i) => (
            <motion.span
              key={size}
              className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-grape/70 ${size}`}
              initial={false}
              animate={
                reduce ? undefined : { scale: [0.55, 1.75], opacity: [0.8, 0] }
              }
              transition={{
                duration: 2.9,
                repeat: Infinity,
                ease: "easeOut",
                delay: i * 0.85,
              }}
            />
          ))}
          <span className="h-4 w-4 rounded-full border-2 border-ink bg-grape" />
          <span className="absolute -right-1 -top-1 font-mono text-[10px] font-bold text-ink-soft">
            ◎
          </span>
        </div>
      </div>

      {RADAR_PILLS.map((pill) => (
        <Chip
          key={pill.label}
          reduce={reduce}
          style={pill.style}
          delay={pill.delay}
          duration={3.6}
          lift={5}
          className={pill.tone}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              pill.label === "Active"
                ? "bg-mint-600"
                : pill.label === "Slowing"
                  ? "bg-amber-600"
                  : "bg-rose-500"
            }`}
          />
          {pill.label}
        </Chip>
      ))}
    </>
  );
}

/* --------------------------------------------------------- 4 · Reports */

const REPORT_PILLS = [
  { label: "Frozen", icon: "❄", tone: "bg-mint-tint" },
  { label: "CSV", icon: "↓", tone: "bg-card" },
  { label: "UTC", icon: "◷", tone: "bg-sky-tint" },
];

function ReportsScene({ reduce }: { reduce: boolean }) {
  return (
    <>
      <span className="absolute left-[7%] top-[16%] rounded-full border-2 border-ink bg-butter px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.1em] shadow-[2px_2px_0_#1a1714]">
        Week 2 snapshot
      </span>

      <div className="absolute inset-x-0 bottom-5 flex items-end justify-center gap-2">
        {REPORT_PILLS.map((pill, i) => (
          <motion.span
            key={pill.label}
            className={`inline-flex items-center gap-1.5 rounded-full border-2 border-ink px-2.5 py-1.5 font-mono text-[10px] font-bold shadow-[2px_2px_0_#1a1714] sm:text-[11px] ${pill.tone}`}
            initial={false}
            animate={
              reduce
                ? undefined
                : {
                    y: [-26, 0, 0, 0],
                    opacity: [0, 1, 1, 1],
                    rotate: [-4, 0, 0, 0],
                  }
            }
            transition={{
              duration: 3.8,
              times: [0, 0.16, 0.84, 1],
              repeat: Infinity,
              repeatDelay: 0.6,
              delay: i * 0.22,
              ease: "easeOut",
            }}
          >
            <span aria-hidden>{pill.icon}</span>
            {pill.label}
          </motion.span>
        ))}
      </div>
    </>
  );
}

/* ----------------------------------------------------------- 5 · Queue */

const QUEUE_BUBBLES = [
  { label: "Inspect", icon: "◎", tone: "bg-sky-tint" },
  { label: "Approve", icon: "✓", tone: "bg-mint-tint" },
  { label: "Reject", icon: "✕", tone: "bg-tomato-tint" },
];

function QueueScene({ reduce }: { reduce: boolean }) {
  return (
    <>
      <span className="absolute left-1/2 top-4 -translate-x-1/2 font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-ink-soft">
        review queue
      </span>

      <div className="absolute inset-0 flex flex-wrap items-center justify-center gap-2 px-3">
        {QUEUE_BUBBLES.map((bubble, i) => (
          <motion.span
            key={bubble.label}
            className={`inline-flex items-center gap-1.5 rounded-2xl border-2 border-ink px-2.5 py-2 font-mono text-[10px] font-bold shadow-[2px_2px_0_#1a1714] sm:text-[11px] ${bubble.tone}`}
            initial={false}
            animate={
              reduce
                ? undefined
                : {
                    scale: [0.86, 1.06, 1, 1],
                    opacity: [0, 1, 1, 1],
                    y: [8, 0, 0, 0],
                  }
            }
            transition={{
              duration: 3.6,
              times: [0, 0.15, 0.8, 1],
              repeat: Infinity,
              repeatDelay: 0.8,
              delay: i * 0.55,
              ease: "easeOut",
            }}
          >
            <span className="grid h-4 w-4 place-items-center rounded-full border border-ink bg-card text-[9px]">
              {bubble.icon}
            </span>
            {bubble.label}
          </motion.span>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------- 6 · Spot-checks */

function SpotCheckScene({ reduce }: { reduce: boolean }) {
  return (
    <>
      <span
        aria-hidden
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 select-none font-mono text-4xl font-black text-ink/15"
      >
        {"</>"}
      </span>

      <Chip
        reduce={reduce}
        style={{ left: "6%", top: "18%" }}
        delay={0.3}
        className="bg-grape-tint"
        tilt={-3}
      >
        PR #84
      </Chip>
      <Chip
        reduce={reduce}
        style={{ right: "6%", top: "30%" }}
        delay={1.2}
        className="bg-mint-tint"
        lift={9}
      >
        Pass ✓
      </Chip>
      <Chip
        reduce={reduce}
        style={{ left: "12%", bottom: "14%" }}
        delay={2}
        className="bg-tomato-tint"
        tilt={3}
      >
        Flag !
      </Chip>

      <span className="absolute bottom-4 right-[8%] rotate-[-6deg] rounded-full border-2 border-ink bg-card px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.1em] shadow-[2px_2px_0_#1a1714]">
        sample 3
      </span>
    </>
  );
}

/* --------------------------------------------------------------- stage */

const SCENES: Record<VignetteKind, (props: { reduce: boolean }) => ReactNode> = {
  pr: PrScene,
  tracker: TrackerScene,
  radar: RadarScene,
  reports: ReportsScene,
  queue: QueueScene,
  spotcheck: SpotCheckScene,
};

export default function CapabilityVignette({
  kind,
  tint,
}: {
  kind: VignetteKind;
  tint: string;
}) {
  const reduced = useReducedMotion();
  const reduce = reduced === true;
  const Scene = SCENES[kind];

  return (
    <div
      aria-hidden
      className={`relative h-[160px] overflow-hidden border-b-[3px] border-ink grid-bg ${tint}`}
    >
      <Scene reduce={reduce} />
    </div>
  );
}
