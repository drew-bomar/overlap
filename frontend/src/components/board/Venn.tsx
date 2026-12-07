"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";

import { cn } from "@/lib/utils";

// Venn, the Ask assistant: the Overlap logo's two circles with a face.
//   idle      blinks every 4-9s (random), eyes widen on hover
//   thinking  eyes drift side to side
//   focused   eyes narrow, mouth goes neutral (looking into a conflict)
//   happy     closed, smiling eyes (an answer just arrived)
//   closed    eyes shut, still smiling (not peeking while you type a password)
// `greet` changing triggers a double blink. Only the face moves; the circles never do.
export type VennMood = "idle" | "thinking" | "focused" | "happy" | "closed";

const INDIGO = "#5047dc";
const GREEN = "#3caf68";
const OVERLAP = "#04606e";

// geometry traced from the reference art (viewBox units)
const LEFT = { cx: 56, cy: 54 };
const RIGHT = { cx: 96, cy: 54 };
const R = 37;
const EYES = [
  { cx: 50, cy: 49 },
  { cx: 102, cy: 49 },
];
const SMILE = "M70.6 64.2 Q76.3 71.6 82 64.2";
const NEUTRAL = "M71.6 66.6 Q76.3 66.6 81 66.6";

export default function Venn({
  size = 32,
  mood = "idle",
  greet,
  className,
  title,
  still = false,
}: {
  size?: number; // width in px; height is two thirds of it
  mood?: VennMood;
  greet?: number; // bump to double-blink
  className?: string;
  title?: string; // accessible name; decorative when omitted
  still?: boolean; // no idle blinking (e.g. avatars repeated down a conversation)
}) {
  const reduce = useReducedMotion();
  // unique per instance (several Venns can share a page), safe inside url(#...)
  const clipId = `venn-${useId().replace(/[^\w-]/g, "")}`;
  const [blinks, setBlinks] = useState(0); // each increment plays one blink
  const [double, setDouble] = useState(false);
  const [hover, setHover] = useState(false);
  // small renders get bolder features so the face survives at navbar size
  const small = size < 48;
  const eyeR = small ? 7.5 : 5;
  const stroke = small ? 4.6 : 2.4;

  // idle blinking at random intervals
  useEffect(() => {
    if (reduce || still || mood === "happy" || mood === "closed") return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(
        () => {
          setDouble(false);
          setBlinks((b) => b + 1);
          schedule();
        },
        4000 + Math.random() * 5000,
      );
    };
    schedule();
    return () => clearTimeout(timer);
  }, [reduce, still, mood]);

  // greet changed: double blink (state adjusted during render, React's pattern for
  // responding to a prop change)
  const [seenGreet, setSeenGreet] = useState(greet);
  if (greet !== seenGreet) {
    setSeenGreet(greet);
    if (greet && !reduce) {
      setDouble(true);
      setBlinks((b) => b + 1);
    }
  }

  const squint = mood === "closed" ? 0.12 : mood === "focused" ? 0.7 : 1;
  const blink = double
    ? [squint, 0.1, squint, 0.1, squint]
    : [squint, 0.1, squint];
  const drift =
    mood === "thinking" && !reduce
      ? { x: [0, -2.4, -2.4, 2.4, 2.4, 0] }
      : { x: 0 };

  return (
    <svg
      viewBox="17 15 118 78"
      width={size}
      height={(size * 78) / 118}
      // inline so parents that size icons (e.g. Button's [&_svg]:size-4) can't shrink him
      style={{ width: size, height: (size * 78) / 118 }}
      className={cn("shrink-0 overflow-visible", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx={LEFT.cx} cy={LEFT.cy} r={R} />
        </clipPath>
      </defs>
      <circle cx={LEFT.cx} cy={LEFT.cy} r={R} fill={INDIGO} />
      <circle cx={RIGHT.cx} cy={RIGHT.cy} r={R} fill={GREEN} />
      <circle
        cx={RIGHT.cx}
        cy={RIGHT.cy}
        r={R}
        fill={OVERLAP}
        clipPath={`url(#${clipId})`}
      />

      <motion.g
        animate={drift}
        transition={
          mood === "thinking" && !reduce
            ? { duration: 2.4, repeat: Infinity, ease: "easeInOut" }
            : { duration: 0.3 }
        }
      >
        {EYES.map((eye, i) =>
          mood === "happy" ? (
            // closed, smiling eyes: little upward arcs
            <motion.path
              key={`happy-${i}`}
              d={`M${eye.cx - eyeR} ${eye.cy + 1.5} Q${eye.cx} ${eye.cy - eyeR - 1} ${eye.cx + eyeR} ${eye.cy + 1.5}`}
              fill="none"
              stroke="white"
              strokeWidth={stroke}
              strokeLinecap="round"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.15 }}
            />
          ) : (
            <motion.circle
              key={`eye-${i}-${blinks}`}
              cx={eye.cx}
              cy={eye.cy}
              r={eyeR}
              fill="white"
              style={{ transformBox: "fill-box", transformOrigin: "center" }}
              initial={{ scaleY: squint, scale: 1 }}
              animate={{
                scaleY: blinks > 0 && !reduce ? blink : squint,
                scale:
                  hover && !reduce && mood !== "focused" && mood !== "closed"
                    ? 1.12
                    : 1,
              }}
              transition={{
                scaleY: {
                  duration: blinks > 0 ? (double ? 0.5 : 0.22) : 0.18,
                  ease: "easeInOut",
                },
                scale: { duration: 0.2 },
              }}
            />
          ),
        )}
      </motion.g>

      <motion.path
        initial={false}
        animate={{ d: mood === "focused" ? NEUTRAL : SMILE }}
        transition={{ duration: 0.25 }}
        fill="none"
        stroke="white"
        strokeWidth={stroke}
        strokeLinecap="round"
      />
    </svg>
  );
}
