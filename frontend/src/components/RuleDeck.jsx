"use client";

import { useEffect, useRef, useState } from "react";

const RULES = [
  {
    n: 1,
    title: "1 merged PR = 4 EXP",
    text: "One pull request, one payment — whether it declares one task or five.",
    chip: "PR +4 EXP",
    bg: "var(--color-tomato-tint, #ffe1d8)",
    dot: "var(--color-tomato, #f4553a)",
  },
  {
    n: 2,
    title: "Closed ≠ merged",
    text: "A closed pull request without a merge timestamp earns exactly zero.",
    chip: "closed ≠ merged",
    bg: "var(--color-butter-tint, #fff1c7)",
    dot: "var(--color-butter, #ffc93c)",
  },
  {
    n: 3,
    title: "Three separate metrics",
    text: "Task completions, merged PRs and EXP are tracked independently, never conflated.",
    chip: "3 metrics",
    bg: "var(--color-mint-tint, #d5f6e9)",
    dot: "var(--color-mint, #34d399)",
  },
  {
    n: 4,
    title: "Never invented",
    text: "Ambiguous declarations go to the verification queue for human review.",
    chip: "human review",
    bg: "var(--color-sky-tint, #dce8ff)",
    dot: "var(--color-sky-500, #4d8dff)",
  },
  {
    n: 5,
    title: "Deterministic ranking",
    text: "EXP descending, then earliest last merge, then roll number — the rule is published.",
    chip: "ranked",
    bg: "var(--color-grape-tint, #ece3ff)",
    dot: "var(--color-grape, #a77bff)",
  },
  {
    n: 6,
    title: "Public data only",
    text: "The platform reads the public GitHub API. No company credentials, no webhooks.",
    chip: "public data",
    bg: "var(--color-tomato-tint, #ffe1d8)",
    dot: "var(--color-tomato, #f4553a)",
  },
  {
    n: 7,
    title: "Option 1 streaks",
    text: "Consecutive completed weeks counted back from the current week — the run stops at the first incomplete week.",
    chip: "week streak",
    bg: "var(--color-butter-tint, #fff1c7)",
    dot: "var(--color-butter, #ffc93c)",
  },
  {
    n: 8,
    title: "Weekly snapshot freeze",
    text: "A week's standings can be frozen into an immutable snapshot; later activity never rewrites it.",
    chip: "frozen",
    bg: "var(--color-mint-tint, #d5f6e9)",
    dot: "var(--color-mint, #34d399)",
  },
];

const pad = (n) => String(n).padStart(2, "0");

function RuleGlyph({ n }) {
  const common = {
    className: "rd-glyph",
    viewBox: "0 0 64 64",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 3.5,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": "true",
  };

  switch (n) {
    case 1:
      return (
        <svg {...common}>
          <path d="M20 20v24" />
          <path d="M20 32c12 0 12 8 26 8" />
          <circle cx="20" cy="14" r="6" fill="#ffe1d8" />
          <circle cx="20" cy="50" r="6" fill="#fff1c7" />
          <circle cx="46" cy="40" r="7" fill="#d5f6e9" />
        </svg>
      );
    case 2:
      return (
        <svg {...common}>
          <g transform="rotate(-8 24 30)">
            <rect x="7" y="16" width="30" height="26" rx="8" fill="#ffe1d8" />
            <path d="M15 24l14 12M29 24L15 36" strokeWidth="3" />
          </g>
          <g transform="rotate(8 44 36)">
            <rect x="30" y="26" width="27" height="24" rx="8" fill="#d5f6e9" />
            <path d="M37 38l5 5 9-11" strokeWidth="3.2" />
          </g>
        </svg>
      );
    case 3:
      return (
        <svg {...common}>
          <rect x="8" y="34" width="12" height="20" rx="4" fill="#ffe1d8" />
          <rect x="26" y="22" width="12" height="32" rx="4" fill="#fff1c7" />
          <rect x="44" y="14" width="12" height="40" rx="4" fill="#d5f6e9" />
          <path d="M6 58h52" strokeWidth="3" />
        </svg>
      );
    case 4:
      return (
        <svg {...common}>
          <circle cx="27" cy="26" r="14" fill="#dce8ff" />
          <path d="M38 37l12 12" strokeWidth="5" />
          <text
            x="27"
            y="32"
            textAnchor="middle"
            fontFamily="var(--font-bricolage), system-ui, sans-serif"
            fontWeight="800"
            fontSize="17"
            fill="currentColor"
            stroke="none"
          >
            ?
          </text>
        </svg>
      );
    case 5:
      return (
        <svg {...common}>
          <rect x="7" y="30" width="14" height="24" rx="3" fill="#dce8ff" />
          <rect x="25" y="18" width="14" height="36" rx="3" fill="#ffc93c" />
          <rect x="43" y="36" width="14" height="18" rx="3" fill="#d5f6e9" />
          <path d="M5 56h54" strokeWidth="3" />
          <path d="M32 6l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6z" fill="#ffc93c" strokeWidth="2.5" />
        </svg>
      );
    case 6:
      return (
        <svg {...common}>
          <circle cx="32" cy="32" r="19" fill="#d5f6e9" />
          <ellipse cx="32" cy="32" rx="8" ry="19" strokeWidth="3" />
          <path d="M13 32h38M16 21h32M16 43h32" strokeWidth="3" />
        </svg>
      );
    case 7:
      return (
        <svg {...common}>
          <path
            d="M35 7c2 8 11 11 11 21a14 14 0 0 1-28 0c0-7 4-11 8-15 0 5 2 7 4 7-2-5-1-10 5-13z"
            fill="#ff5a36"
          />
          <path
            d="M33 31c1 4 5 6 5 10a6 6 0 0 1-12 0c0-4 3-6 7-10z"
            fill="#ffc93c"
            strokeWidth="2.5"
          />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="32" cy="32" r="20" fill="#dce8ff" />
          <path d="M32 14v36M16 23l32 18M48 23L16 41" strokeWidth="3" />
          <path d="M27 19l5-5 5 5M27 45l5 5 5-5" strokeWidth="2.5" />
          <circle cx="32" cy="32" r="3.5" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

function CardFaces({ rule }) {
  return (
    <>
      <span className="rd-slab" style={{ transform: "translateZ(-1.2px)" }} aria-hidden="true" />
      <span className="rd-slab" style={{ transform: "translateZ(0)" }} aria-hidden="true" />
      <span className="rd-slab" style={{ transform: "translateZ(1.2px)" }} aria-hidden="true" />

      <span className="rd-face rd-face--back" aria-hidden="true">
        <span className="rd-back__rings" />
        <span className="rd-back__frame" />
        <span className="rd-back__tag">8 rules</span>
        <span className="rd-back__tile">D</span>
        <span className="rd-back__word">DOTSET</span>
        <span className="rd-back__sub">RULE PACK</span>
      </span>

      <span className="rd-face rd-face--front">
        <span className="rd-front__head">
          <span className="rd-front__meta">
            <span className="rd-front__eyebrow">Rule card</span>
            <span className="rd-front__count">{pad(rule.n)} / 8</span>
          </span>
          <span className="rd-front__title">{rule.title}</span>
        </span>
        <span className="rd-front__art" style={{ background: rule.bg }}>
          <span className="rd-front__ring" aria-hidden="true" />
          <span className="rd-front__chip" aria-hidden="true">{rule.chip}</span>
          <span className="rd-front__tile" aria-hidden="true">
            <RuleGlyph n={rule.n} />
          </span>
          <span className="rd-front__num" aria-hidden="true">{pad(rule.n)}</span>
        </span>
        <span className="rd-front__text">{rule.text}</span>
        <span className="rd-front__foot">
          <span>DOTSET</span>
          <span>GitHub-verified</span>
        </span>
      </span>
    </>
  );
}

export default function RuleDeck() {
  const [phase, setPhase] = useState("open");
  const [current, setCurrent] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [flipSide, setFlipSide] = useState(1);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [flying, setFlying] = useState(null);
  const [collected, setCollected] = useState([]);
  const [binderCard, setBinderCard] = useState(null);
  const [live, setLive] = useState("");
  const [reduce, setReduce] = useState(false);
  const [cardTilt, setCardTilt] = useState({ x: 0, y: 0 });

  const timers = useRef(new Set());
  const drag = useRef({ active: false, startX: 0, pid: null });
  const lastSwipe = useRef(0);
  const topRef = useRef(null);
  const backRef = useRef(null);
  const wantFocus = useRef(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduce(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, []);

  useEffect(() => {
    if (binderCard !== null) backRef.current?.focus();
  }, [binderCard]);

  useEffect(() => {
    if (wantFocus.current && phase === "open" && binderCard === null) {
      wantFocus.current = false;
      topRef.current?.focus();
    }
  }, [current, phase, binderCard]);

  const later = (fn, ms) => {
    const id = window.setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
    return id;
  };

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
  };

  const beginFlip = (side = 1) => {
    if (revealed || flying) return;
    const rule = RULES[current];
    setFlipSide(side);
    setRevealed(true);
    setDragX(0);
    setLive(`Rule ${rule.n} of ${RULES.length}: ${rule.title}. ${rule.text}`);
  };

  const advance = (keepFocus = false) => {
    const rule = RULES[current];
    setCollected((prev) => (prev.includes(current) ? prev : [...prev, current]));
    setRevealed(false);
    setFlipSide(1);
    setDragX(0);
    setDragging(false);
    setFlying(null);
    setCardTilt({ x: 0, y: 0 });
    if (current >= RULES.length - 1) {
      setPhase("done");
      setLive("All 8 rules collected. They are in your binder below.");
      return;
    }
    setCurrent(current + 1);
    setLive(`Card ${rule.n} collected. Swipe the next card to turn it over.`);
    if (keepFocus) wantFocus.current = true;
  };

  const flyAway = (dir) => {
    if (!revealed || flying) return;
    setFlying(dir);
    later(() => advance(false), reduce ? 60 : 360);
  };

  const onCardPointerDown = (e) => {
    if (flying || phase !== "open" || binderCard !== null) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { active: true, startX: e.clientX, pid: e.pointerId };
    setDragging(true);
    setDragX(0);
  };

  const onCardPointerMove = (e) => {
    if (!drag.current.active || drag.current.pid !== e.pointerId) return;
    const dx = e.clientX - drag.current.startX;
    setDragX(dx);
  };

  const onCardPointerUp = (e) => {
    if (!drag.current.active || drag.current.pid !== e.pointerId) return;
    const dx = e.clientX - drag.current.startX;
    drag.current = { active: false, startX: 0, pid: null };
    setDragging(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!revealed) {
      if (Math.abs(dx) >= 50) {
        lastSwipe.current = Date.now();
        beginFlip(dx >= 0 ? 1 : -1);
      } else {
        setDragX(0);
      }
      return;
    }
    if (Math.abs(dx) >= 70) {
      lastSwipe.current = Date.now();
      flyAway(dx >= 0 ? 1 : -1);
    } else {
      setDragX(0);
    }
  };

  const onCardPointerCancel = () => {
    drag.current = { active: false, startX: 0, pid: null };
    setDragging(false);
    setDragX(0);
  };

  const onCardClick = (e) => {
    if (flying || Date.now() - lastSwipe.current < 450) return;
    if (e.detail === 0) {
      if (revealed) advance(true);
      else beginFlip(1);
      return;
    }
    if (!revealed) beginFlip(1);
  };

  const handleDeckMove = (e) => {
    if (reduce || dragging || flying || e.pointerType !== "mouse") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setCardTilt({
      x: Math.max(-10, Math.min(10, -ny * 20)),
      y: Math.max(-10, Math.min(10, nx * 20)),
    });
  };

  const resetCardTilt = () => {
    if (!dragging) {
      setCardTilt({ x: 0, y: 0 });
    }
  };

  const openBinder = (i) => {
    const rule = RULES[i];
    setBinderCard(i);
    setLive(`Rule ${rule.n} of ${RULES.length}: ${rule.title}. ${rule.text}`);
  };

  const resetDeck = () => {
    clearTimers();
    setPhase("open");
    setCurrent(0);
    setRevealed(false);
    setFlipSide(1);
    setDragX(0);
    setDragging(false);
    setFlying(null);
    setCollected([]);
    setBinderCard(null);
    setCardTilt({ x: 0, y: 0 });
    setLive("Deck reset. Swipe the top card to turn it over.");
  };

  const visible = RULES.slice(current, Math.min(current + 3, RULES.length));
  const dragRotateY =
    !revealed && dragging ? Math.max(-100, Math.min(100, dragX * 0.7)) : 0;
  const rotateY =
    (revealed ? flipSide * 180 : 0) +
    dragRotateY +
    (dragging || flying ? 0 : cardTilt.y);
  const rotateX = dragging || flying ? 0 : cardTilt.x;
  const translateX = flying
    ? flying * (reduce ? 140 : 900)
    : dragging
      ? revealed
        ? dragX
        : dragX * 0.25
      : 0;
  const rotateZ = flying
    ? flying * 24
    : revealed && dragging
      ? Math.max(-16, Math.min(16, dragX * 0.06))
      : 0;

  const topStyle = {
    transform: `translateX(${translateX}px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) rotateZ(${rotateZ}deg)`,
    transition: dragging
      ? "none"
      : flying
        ? "transform .36s ease-in, opacity .3s ease-in"
        : "transform .55s cubic-bezier(.34, 1.56, .64, 1), opacity .3s ease",
    opacity: flying ? 0 : 1,
  };

  const hint = flying
    ? "Dealing the next card…"
    : !revealed
      ? "Swipe the card to turn it over"
      : current === RULES.length - 1
        ? "Swipe to finish"
        : "Swipe it away for the next card";

  return (
    <div className="rd-root">
      <style>{CSS}</style>
      <div className="rd-panel">
        <div className="rd-open">
            {binderCard !== null ? (
              <div className="rd-stage">
                <div className="rd-stage-card">
                  <span className="rd-floor" aria-hidden="true" />
                  <div className="rd-card3d" style={{ transform: "rotateY(180deg)" }}>
                    <CardFaces rule={RULES[binderCard]} />
                  </div>
                </div>
                <button
                  ref={backRef}
                  type="button"
                  className="rd-btn"
                  onClick={() => setBinderCard(null)}
                >
                  Back to the deck
                </button>
              </div>
            ) : phase === "done" ? (
              <div className="rd-deck-area rd-deck-area--end">
                <div className="rd-end">
                  <p className="rd-end__text">
                    That&apos;s every rule. All 8 cards are in your binder below. Tap any of
                    them to read it again.
                  </p>
                  <button type="button" className="rd-btn rd-btn--yellow" onClick={resetDeck}>
                    Shuffle / Start over
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div
                  className="rd-deck-area"
                  onPointerMove={handleDeckMove}
                  onPointerLeave={resetCardTilt}
                >
                  <div className="rd-deck">
                    <span className="rd-floor" aria-hidden="true" />
                    {visible.map((rule, stackIndex) => {
                      const isTop = stackIndex === 0;
                      return (
                        <div
                          key={rule.n}
                          className={`rd-stack${isTop ? " rd-stack--top" : ""}`}
                          style={{ "--stack": stackIndex, zIndex: 10 - stackIndex }}
                          aria-hidden={isTop ? undefined : "true"}
                        >
                          <div
                            className={`rd-deal${isTop ? "" : " rd-deal--still"}`}
                            key={isTop ? `deal-${current}` : undefined}
                          >
                            {isTop ? (
                              <button
                                ref={topRef}
                                type="button"
                                className="rd-card-btn"
                                aria-label={
                                  revealed
                                    ? `Rule ${rule.n} of 8: ${rule.title}. ${rule.text}`
                                    : `Face-down rule card ${rule.n} of 8. Press Enter to turn it over.`
                                }
                                onClick={onCardClick}
                                onPointerDown={onCardPointerDown}
                                onPointerMove={onCardPointerMove}
                                onPointerUp={onCardPointerUp}
                                onPointerCancel={onCardPointerCancel}
                              >
                                <div className="rd-card3d" style={topStyle}>
                                  <CardFaces rule={rule} />
                                </div>
                              </button>
                            ) : (
                              <div className="rd-card-btn rd-card-btn--static" aria-hidden="true">
                                <div className="rd-card3d" style={{ transform: "rotateY(0deg)" }}>
                                  <CardFaces rule={rule} />
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <p className="rd-hint">{hint}</p>
              </>
            )}

            <div className="rd-binder">
              <div className="rd-binder__head">
                <span>Your binder</span>
                <span>
                  {collected.length} of {RULES.length} collected
                </span>
              </div>
              <div className="rd-binder__grid">
                {RULES.map((rule, i) => {
                  const owned = collected.includes(i);
                  return owned ? (
                    <button
                      key={rule.n}
                      type="button"
                      className="rd-slot rd-slot--own"
                      onClick={() => openBinder(i)}
                      aria-label={`Read rule ${rule.n}: ${rule.title}`}
                    >
                      <span
                        className="rd-slot__dot"
                        style={{ background: rule.dot }}
                        aria-hidden="true"
                      />
                      <span className="rd-slot__n" style={{ background: rule.bg }}>
                        {pad(rule.n)}
                      </span>
                      <span className="rd-slot__t">{rule.title}</span>
                    </button>
                  ) : (
                    <div key={rule.n} className="rd-slot rd-slot--empty" aria-hidden="true">
                      <span>?</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

        <p className="rd-sr-only" aria-live="polite">
          {live}
        </p>
      </div>
    </div>
  );
}

const CSS = String.raw`.rd-root { --rd-ink: var(--ink, #1b1410); --rd-paper: var(--paper, #fbf6ec); --rd-paper-deep: var(--paper-deep, #f3ead9); --rd-card: var(--card, #fffdf8); --rd-red: var(--color-tomato, #f4553a); --rd-yellow: var(--color-butter, #ffc93c); --rd-mint: var(--color-mint, #34d399); --rd-sky: var(--color-sky-500, #4d8dff); --rd-grape: var(--color-grape, #a77bff); margin-top: 3rem; color: var(--rd-ink); font-family: inherit; min-width: 0; touch-action: pan-y; }
.rd-root *, .rd-root *::before, .rd-root *::after { box-sizing: border-box; }
.rd-panel { position: relative; max-width: 1160px; margin: 0 auto; padding: clamp(18px, 3vw, 32px); border: 3px solid var(--rd-ink); border-radius: 28px; background-color: var(--rd-paper-deep); box-shadow: 8px 8px 0 var(--rd-ink); overflow: hidden; }
.rd-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.rd-hint { margin: 14px 0 0; text-align: center; font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 11px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: rgba(27, 20, 16, .62); }
.rd-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 11px 20px; border: 3px solid var(--rd-ink); border-radius: 999px; background: var(--rd-card); color: var(--rd-ink); font-family: inherit; font-size: 13px; font-weight: 800; cursor: pointer; box-shadow: 4px 4px 0 var(--rd-ink); transition: transform .15s ease, box-shadow .15s ease, background-color .15s ease; }
.rd-btn:hover { transform: translate(-2px, -2px); box-shadow: 6px 6px 0 var(--rd-ink); }
.rd-btn:active { transform: translate(2px, 2px); box-shadow: 0 0 0 var(--rd-ink); }
.rd-btn:focus-visible { outline: 4px solid var(--rd-sky); outline-offset: 4px; }
.rd-btn--yellow { background: var(--rd-yellow); }
.rd-open { display: flex; flex-direction: column; gap: 6px; animation: rd-rise .5s ease both; }
@keyframes rd-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
.rd-deck-area { position: relative; display: flex; align-items: center; justify-content: center; min-height: 480px; padding: 18px 0 26px; touch-action: pan-y; }
.rd-deck { position: relative; width: min(320px, 86vw); aspect-ratio: 3 / 4; perspective: 1100px; }
.rd-stack { position: absolute; inset: 0; transform: translateY(calc(var(--stack) * -12px)) scale(calc(1 - var(--stack) * .045)); transition: transform .35s ease; }
.rd-stack--top { transform: none; }
.rd-floor { position: absolute; left: 50%; bottom: -26px; width: 64%; height: 30px; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(27, 20, 16, .3), transparent 72%); filter: blur(7px); pointer-events: none; }
.rd-deal { position: absolute; inset: 0; animation: rd-deal .5s cubic-bezier(.2, .9, .3, 1.15) both; }
.rd-deal--still { animation: none; }
@keyframes rd-deal { from { opacity: 0; transform: translateY(34px) scale(.94); } to { opacity: 1; transform: none; } }
.rd-card-btn { position: absolute; inset: 0; display: block; padding: 0; margin: 0; border: 0; border-radius: 22px; background: transparent; text-align: left; cursor: grab; touch-action: pan-y; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; outline: none; }
.rd-card-btn:active { cursor: grabbing; }
.rd-card-btn:focus-visible { outline: 4px solid var(--rd-sky); outline-offset: 7px; }
.rd-card-btn--static { cursor: default; }
.rd-card3d { position: absolute; inset: 0; transform-style: preserve-3d; pointer-events: none; will-change: transform; }
.rd-slab { position: absolute; inset: 2px; border-radius: 20px; border: 2px solid var(--rd-ink); background: linear-gradient(160deg, #fffdf8, #e8dcc7); }
.rd-face { position: absolute; inset: 0; border-radius: 22px; border: 3px solid var(--rd-ink); overflow: hidden; backface-visibility: hidden; -webkit-backface-visibility: hidden; background: var(--rd-card); box-shadow: 6px 6px 0 var(--rd-ink), 0 18px 30px -22px rgba(26, 23, 20, .4); }
.rd-face--back { transform: translateZ(1.6px); background: radial-gradient(circle at 30% 18%, #ff8a63, transparent 55%), linear-gradient(155deg, #f4553a, #c8301a 70%, #9e2412); }
.rd-face--front { transform: rotateY(180deg) translateZ(1.6px); display: flex; flex-direction: column; }
.rd-face--back::after { content: ""; position: absolute; inset: 0; pointer-events: none; mix-blend-mode: overlay; opacity: .82; background: linear-gradient(118deg, transparent 26%, rgba(255, 105, 180, .55) 43%, rgba(80, 220, 255, .55) 52%, rgba(255, 225, 90, .55) 61%, transparent 78%); }
.rd-back__rings { position: absolute; inset: 12px; border-radius: 16px; }
.rd-back__rings::after { content: ""; position: absolute; inset: 0; background: repeating-conic-gradient(from 0deg at 50% 42%, rgba(255, 253, 248, .13) 0deg 9deg, transparent 9deg 24deg); -webkit-mask-image: radial-gradient(circle at 50% 42%, #000 0 40%, transparent 68%); mask-image: radial-gradient(circle at 50% 42%, #000 0 40%, transparent 68%); }
.rd-back__frame { position: absolute; inset: 12px; border: 2px dashed rgba(255, 253, 248, .55); border-radius: 16px; }
.rd-back__frame::before, .rd-back__frame::after { content: "✦"; position: absolute; font-size: 11px; line-height: 1; color: rgba(255, 253, 248, .85); }
.rd-back__frame::before { top: -7px; left: -4px; }
.rd-back__frame::after { right: -4px; bottom: -7px; }
.rd-back__tag { position: absolute; top: 22px; left: 50%; z-index: 2; transform: translateX(-50%) rotate(-3deg); padding: 4px 10px; border: 2px solid var(--rd-ink); border-radius: 999px; background: var(--rd-yellow); font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 9px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: var(--rd-ink); box-shadow: 2px 2px 0 rgba(26, 23, 20, .85); }
.rd-back__tile { position: absolute; left: 50%; top: 44%; transform: translate(-50%, -50%) rotate(-6deg); display: grid; place-items: center; width: 104px; height: 104px; border: 3px solid var(--rd-ink); border-radius: 26px; background: radial-gradient(circle at 30% 22%, #fffdf8, #f3ead9 72%); box-shadow: 0 6px 0 rgba(27, 20, 16, .85), inset 0 -8px 14px rgba(120, 90, 50, .16); font-family: var(--font-bricolage), system-ui, sans-serif; font-size: 62px; font-weight: 800; font-style: italic; line-height: 1; }
.rd-back__word { position: absolute; left: 0; right: 0; bottom: 38px; text-align: center; font-family: var(--font-bricolage), system-ui, sans-serif; font-size: 21px; font-weight: 800; letter-spacing: .16em; color: #fffdf8; text-shadow: 2px 2px 0 rgba(27, 20, 16, .8); }
.rd-back__sub { position: absolute; left: 0; right: 0; bottom: 22px; text-align: center; font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 8px; font-weight: 700; letter-spacing: .28em; color: rgba(255, 253, 248, .8); }
.rd-front__head { display: flex; flex-direction: column; gap: 7px; padding: 15px 16px 11px; }
.rd-front__meta { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.rd-front__eyebrow { font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 10px; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; color: rgba(26, 23, 20, .58); }
.rd-front__count { padding: 2px 8px; border: 2px solid var(--rd-ink); border-radius: 999px; background: var(--rd-paper); font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 10.5px; font-weight: 800; letter-spacing: .02em; white-space: nowrap; }
.rd-front__title { font-family: var(--font-bricolage), system-ui, sans-serif; font-size: 22px; font-weight: 800; line-height: 1.06; letter-spacing: -.015em; color: var(--rd-ink); }
.rd-front__art { position: relative; flex: 1 1 auto; min-height: 150px; display: grid; place-items: center; overflow: hidden; border-top: 2.5px solid var(--rd-ink); border-bottom: 2.5px solid var(--rd-ink); }
.rd-front__ring { position: absolute; left: 50%; top: 50%; width: 132px; height: 132px; transform: translate(-50%, -50%); border: 2px dashed rgba(26, 23, 20, .28); border-radius: 50%; }
.rd-front__chip { position: absolute; top: 11px; left: 11px; z-index: 2; max-width: 72%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transform: rotate(-4deg); padding: 4px 9px; border: 2px solid var(--rd-ink); border-radius: 999px; background: var(--rd-card); font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 10px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; color: var(--rd-ink); box-shadow: 2px 2px 0 rgba(26, 23, 20, .9); }
.rd-front__tile { position: absolute; left: 50%; top: 50%; z-index: 1; width: 112px; height: 112px; transform: translate(-50%, -50%) rotate(-5deg); display: grid; place-items: center; border: 3px solid var(--rd-ink); border-radius: 26px; background: radial-gradient(circle at 30% 20%, #fffdf8, #f3ead9 75%); box-shadow: 5px 5px 0 rgba(26, 23, 20, .9), inset 0 -8px 14px rgba(120, 90, 50, .14); }
.rd-glyph { width: 62px; height: 62px; }
.rd-glyph text { font-family: var(--font-bricolage), system-ui, sans-serif; font-weight: 800; }
.rd-front__num { position: absolute; right: 11px; bottom: 10px; z-index: 2; display: grid; place-items: center; width: 42px; height: 42px; transform: rotate(4deg); border: 2.5px solid var(--rd-ink); border-radius: 50%; background: var(--rd-yellow); font-family: var(--font-bricolage), system-ui, sans-serif; font-size: 15px; font-weight: 800; color: var(--rd-ink); box-shadow: 2px 2px 0 rgba(26, 23, 20, .9); }
.rd-front__text { display: block; flex: 0 0 auto; padding: 13px 16px 12px; font-family: var(--font-figtree), system-ui, sans-serif; font-size: 15px; font-weight: 500; line-height: 1.5; color: var(--rd-ink); }
.rd-front__foot { display: flex; justify-content: space-between; gap: 10px; margin-top: auto; padding: 10px 16px 13px; border-top: 2px dashed rgba(26, 23, 20, .22); font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 9.5px; font-weight: 700; letter-spacing: .13em; text-transform: uppercase; color: rgba(26, 23, 20, .55); }
.rd-deck-area--end { min-height: 320px; }
.rd-stage { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; min-height: 480px; padding: 20px 0 24px; }
.rd-stage-card { position: relative; width: min(320px, 86vw); aspect-ratio: 3 / 4; perspective: 1100px; }
.rd-end { width: min(560px, 100%); padding: 30px 24px; border: 3px dashed var(--rd-ink); border-radius: 22px; background: var(--rd-card); text-align: center; box-shadow: 5px 5px 0 rgba(26, 23, 20, .12); }
.rd-end__text { margin: 0 auto 20px; max-width: 42ch; font-size: 16px; line-height: 1.5; }
.rd-binder { width: 100%; max-width: 760px; margin: 6px auto 0; padding-top: 18px; border-top: 2px dashed rgba(26, 23, 20, .22); }
.rd-binder__head { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 12px; font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 11px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: rgba(26, 23, 20, .6); }
.rd-binder__grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.rd-slot { position: relative; min-height: 80px; padding: 8px 9px; border: 2.5px solid var(--rd-ink); border-radius: 14px; background: var(--rd-card); box-shadow: 3px 3px 0 var(--rd-ink); }
.rd-slot--own { text-align: left; font-family: inherit; color: var(--rd-ink); cursor: pointer; transition: transform .16s ease, box-shadow .16s ease; }
.rd-slot--own:hover { transform: translate(-2px, -2px); box-shadow: 5px 5px 0 var(--rd-ink); }
.rd-slot--own:focus-visible { outline: 4px solid var(--rd-sky); outline-offset: 3px; }
.rd-slot--empty { display: grid; place-items: center; border-style: dashed; background: rgba(255, 253, 248, .5); box-shadow: none; color: rgba(26, 23, 20, .3); font-family: var(--font-bricolage), system-ui, sans-serif; font-size: 24px; font-weight: 800; }
.rd-slot__dot { position: absolute; top: 8px; right: 8px; width: 9px; height: 9px; border: 1.5px solid var(--rd-ink); border-radius: 50%; }
.rd-slot__n { display: inline-block; padding: 1px 6px; border: 1.5px solid var(--rd-ink); border-radius: 999px; font-family: var(--font-jetbrains), ui-monospace, monospace; font-size: 9px; font-weight: 800; letter-spacing: .08em; }
.rd-slot__t { display: block; margin-top: 6px; padding-right: 10px; font-family: var(--font-bricolage), system-ui, sans-serif; font-size: 13px; font-weight: 700; line-height: 1.15; }
@media (max-width: 640px) {
  .rd-root { margin-top: 2rem; }
  .rd-panel { padding: 16px 10px; border-radius: 22px; box-shadow: 6px 6px 0 var(--rd-ink); }
  .rd-deck-area { min-height: 430px; }
  .rd-front__head { padding: 13px 14px 10px; }
  .rd-front__title { font-size: 20px; }
  .rd-front__art { min-height: 132px; height: auto; }
  .rd-front__tile { width: 96px; height: 96px; border-radius: 22px; }
  .rd-glyph { width: 52px; height: 52px; }
  .rd-front__ring { width: 120px; height: 120px; }
  .rd-front__text { padding: 11px 14px 10px; font-size: 14px; }
  .rd-front__foot { padding: 9px 14px 12px; font-size: 8.5px; }
  .rd-binder__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rd-end { padding: 24px 18px; }
  .rd-hint { font-size: 10px; }
}
@media (max-width: 380px) {
  .rd-front__head { padding: 12px 12px 9px; }
  .rd-front__title { font-size: 18px; }
  .rd-front__eyebrow { font-size: 9px; }
  .rd-front__chip { font-size: 9px; padding: 3px 7px; }
  .rd-front__art { min-height: 112px; }
  .rd-front__tile { width: 84px; height: 84px; border-radius: 20px; }
  .rd-glyph { width: 46px; height: 46px; }
  .rd-front__ring { width: 104px; height: 104px; }
  .rd-front__num { width: 36px; height: 36px; font-size: 13px; }
  .rd-front__text { font-size: 13px; line-height: 1.45; padding: 10px 12px 8px; }
  .rd-front__foot { font-size: 8px; padding: 8px 12px 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .rd-open, .rd-deal, .rd-stack, .rd-card3d, .rd-btn, .rd-slot--own { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}
`;
