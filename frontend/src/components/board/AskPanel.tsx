"use client";

import {
  ArrowUp,
  FileSearch,
  Flag,
  ListTree,
  RotateCcw,
  SquareTerminal,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";

import { useBoard } from "@/components/board/BoardProvider";
import Venn, { type VennMood } from "@/components/board/Venn";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { api } from "@/lib/api";
import { chatHistory } from "@/lib/chat";
import { cn } from "@/lib/utils";

type Step = { tool: string; label: string };
type AskReply = { answer: string; steps: Step[]; answered_by: string };
type Message =
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string;
      steps: Step[];
      answeredBy: string;
    }
  | { role: "error"; content: string; question: string };

const SUGGESTIONS = [
  "Who's working right now, and on what?",
  "Is anything risky before I push?",
  "Is anyone touching the same files as me?",
  "Summarize what the team did today",
];

const STEP_ICON: Record<string, typeof Flag> = {
  list_sessions: ListTree,
  get_session: SquareTerminal,
  list_flags: Flag,
  file_activity: FileSearch,
};

// shown in order while waiting, then the last one holds (a typical answer takes
// 5-15s: a round or two of lookups, then writing)
const THINKING: [number, string][] = [
  [0, "Reading your question…"],
  [1500, "Looking up the board…"],
  [5000, "Checking sessions and flags…"],
  [9000, "Putting the answer together…"],
];

const ASK_EVENT = "overlap:ask";
// questions about conflicts get Venn's focused face while he works
const CONFLICT_QUESTION = /flag|conflict|overlap|risk|clash|merge/i;

// Open the Ask Venn panel from anywhere and ask a question in a fresh chat
// (e.g. the Flags page's "Ask Venn about this flag").
export function askVenn(question: string) {
  window.dispatchEvent(new CustomEvent(ASK_EVENT, { detail: question }));
}

export default function AskPanel() {
  const { orgId, repoId } = useBoard();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<string | null>(null); // question in flight
  const [happy, setHappy] = useState(false); // briefly, after an answer lands
  const [greet, setGreet] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const close = () => setOpen(false);
    window.addEventListener("overlap:close-ask", close);
    return () => window.removeEventListener("overlap:close-ask", close);
  }, []);

  // Keep the composer above a phone's on-screen keyboard.
  useEffect(() => {
    if (!open || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const resize = () => {
      if (!sheet.current) return;
      sheet.current.style.height = `${viewport.height}px`;
      sheet.current.style.top = `${viewport.offsetTop}px`;
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, [open]);

  // ⌘J / Ctrl+J toggles the panel from anywhere in the org
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // latest send() for the event listener below, without re-subscribing every render
  const sendRef = useRef<(q: string, fresh?: boolean) => Promise<void>>(null);
  useEffect(() => {
    sendRef.current = send;
  });
  useEffect(() => {
    function onAsk(e: Event) {
      setOpen(true);
      void sendRef.current?.((e as CustomEvent<string>).detail, true);
    }
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, []);

  useEffect(() => {
    if (open) setGreet((g) => g + 1); // a double blink hello
  }, [open]);

  useEffect(() => {
    if (!happy) return;
    const t = setTimeout(() => setHappy(false), 1400);
    return () => clearTimeout(t);
  }, [happy]);

  const mood: VennMood = pending
    ? CONFLICT_QUESTION.test(pending)
      ? "focused"
      : "thinking"
    : happy
      ? "happy"
      : "idle";

  useEffect(() => {
    scroller.current?.scrollTo({
      top: scroller.current.scrollHeight,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [messages, pending]);

  async function send(question: string, fresh = false) {
    const q = question.trim();
    if (!q || (request.current && !fresh)) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const history = fresh ? [] : chatHistory(messages);
    setMessages((ms) => [
      ...(fresh ? [] : ms.filter((m) => m.role !== "error")),
      { role: "user", content: q },
    ]);
    setDraft("");
    setPending(q);
    try {
      const reply = await api<AskReply>(`/orgs/${orgId}/ask`, {
        method: "POST",
        body: { question: q, history, repo_id: repoId },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setMessages((ms) => [
        ...ms,
        {
          role: "assistant",
          content: reply.answer,
          steps: reply.steps,
          answeredBy: reply.answered_by,
        },
      ]);
      setHappy(true);
    } catch (err) {
      if (controller.signal.aborted) return;
      setMessages((ms) => [
        ...ms.slice(0, -1),
        { role: "error", content: (err as Error).message, question: q },
      ]);
      setDraft(q);
    } finally {
      if (request.current === controller && !controller.signal.aborted) {
        request.current = null;
        setPending(null);
      }
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          aria-label="Ask Venn"
          variant="outline"
          size="sm"
          className="gap-1.5 pl-2"
        >
          <Venn size={34} mood={mood} className="-my-1" />
          <span className="hidden sm:inline">Ask Venn</span>
          <kbd className="ml-1 hidden rounded border bg-muted px-1 font-mono text-[10px] text-muted-foreground lg:inline">
            ⌘J
          </kbd>
        </Button>
      </SheetTrigger>
      <SheetContent
        ref={sheet}
        side="right"
        className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <div className="flex items-center gap-2.5 border-b px-4 py-3 pr-12">
          <Venn size={30} mood={mood} greet={greet} />
          <div className="min-w-0">
            <SheetTitle className="text-sm leading-tight font-semibold">
              Venn
            </SheetTitle>
            <SheetDescription className="text-xs leading-tight text-muted-foreground">
              {pending ? "Looking into it…" : "Your team's overlap assistant"}
            </SheetDescription>
          </div>
          {messages.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-7 gap-1 px-2 text-xs text-muted-foreground"
              onClick={() => {
                setMessages([]);
                setDraft("");
                setHappy(false);
                input.current?.focus();
              }}
              disabled={!!pending}
            >
              <RotateCcw className="size-3" /> New chat
            </Button>
          )}
        </div>

        <div
          ref={scroller}
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
        >
          {messages.length === 0 && !pending && (
            <EmptyState greet={greet} onPick={(q) => void send(q)} />
          )}
          {messages.map((m, i) => (
            <MessageView key={i} message={m} onRetry={send} />
          ))}
          <AnimatePresence>
            {pending && <Thinking mood={mood} />}
          </AnimatePresence>
        </div>

        <form
          className="shrink-0 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          onSubmit={(e) => {
            e.preventDefault();
            void send(draft);
          }}
        >
          <div className="flex items-end gap-2 rounded-lg border bg-background px-3 py-2 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
            <textarea
              ref={input}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send(draft);
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder="Ask Venn about sessions, files, or flags…"
              aria-label="Your question"
              className="field-sizing-content max-h-32 min-h-6 min-w-0 flex-1 resize-none bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
            />
            <Button
              type="submit"
              size="icon"
              className="size-7 shrink-0 rounded-md bg-indigo-600 hover:bg-indigo-700"
              disabled={!draft.trim() || !!pending}
              aria-label="Send"
            >
              <ArrowUp className="size-4" />
            </Button>
          </div>
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">
            Venn reads session goals, summaries, and file activity. Overlap
            never sees your code.
          </p>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function EmptyState({
  greet,
  onPick,
}: {
  greet: number;
  onPick: (q: string) => void;
}) {
  return (
    <div className="my-auto flex flex-col items-center px-2 text-center">
      <Venn size={92} greet={greet} title="Venn" className="mb-4" />
      <h3 className="text-lg font-semibold tracking-tight">
        Hi, I&apos;m Venn.
      </h3>
      <p className="mt-1.5 max-w-72 text-sm leading-6 text-muted-foreground">
        I keep an eye on your team&apos;s agent sessions. Ask me who&apos;s
        working on what, where work overlaps, or what to check before you push.
      </p>
      <p className="mt-6 mb-2 self-start text-xs font-medium text-muted-foreground">
        Try asking
      </p>
      <div className="flex w-full flex-col gap-2">
        {SUGGESTIONS.map((q) => (
          <button
            key={q}
            onClick={() => onPick(q)}
            className="rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:border-indigo-300 hover:bg-indigo-50/60"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

function Thinking({ mood }: { mood: VennMood }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const timers = THINKING.slice(1).map(([at], n) =>
      setTimeout(() => setI(n + 1), at),
    );
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="flex items-center gap-2.5 text-sm text-muted-foreground"
      role="status"
    >
      <Venn size={28} mood={mood} />
      <AnimatePresence mode="wait">
        <motion.span
          key={i}
          initial={{ opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -3 }}
          transition={{ duration: 0.2 }}
        >
          {THINKING[i][1]}
        </motion.span>
      </AnimatePresence>
    </motion.div>
  );
}

function MessageView({
  message,
  onRetry,
}: {
  message: Message;
  onRetry: (q: string) => void;
}) {
  if (message.role === "user") {
    return (
      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        className="ml-10 max-w-[calc(100%-2.5rem)] self-end rounded-2xl rounded-br-md bg-indigo-600 px-3.5 py-2 text-sm whitespace-pre-wrap text-white [overflow-wrap:anywhere]"
      >
        {message.content}
      </motion.div>
    );
  }
  if (message.role === "error") {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
        Couldn&apos;t get an answer: {message.content}{" "}
        <button
          className="font-medium underline underline-offset-2"
          onClick={() => onRetry(message.question)}
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="mr-2 flex gap-2.5"
    >
      <Venn size={28} still className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {message.steps.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {message.steps.map((s, i) => {
              const Icon = STEP_ICON[s.tool] ?? ListTree;
              return (
                <span
                  key={i}
                  className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                >
                  <Icon className="size-3 shrink-0" />
                  <span className="truncate">{s.label}</span>
                </span>
              );
            })}
          </div>
        )}
        <Answer text={message.content} />
        {message.answeredBy === "mock" && (
          <p className="text-[11px] text-muted-foreground">
            Rule-based summary (no AI call)
          </p>
        )}
      </div>
    </motion.div>
  );
}

// --- a tiny markdown renderer: paragraphs, bullets, **bold**, `code`, and
// [session N] / [flag N] references that link into the board

function Answer({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*]\s+/.test(line);
    if (!line.trim()) {
      blocks.push({ list: false, lines: [] });
      continue;
    }
    const last = blocks[blocks.length - 1];
    const content = bullet ? line.replace(/^\s*[-*]\s+/, "") : line.trim();
    if (last && last.lines.length > 0 && last.list === bullet) {
      last.lines.push(content);
    } else {
      blocks.push({ list: bullet, lines: [content] });
    }
  }
  return (
    <div className="flex flex-col gap-2 text-sm leading-relaxed">
      {blocks
        .filter((b) => b.lines.length > 0)
        .map((b, i) =>
          b.list ? (
            <ul key={i} className="flex flex-col gap-1 pl-4">
              {b.lines.map((l, j) => (
                <li key={j} className="list-disc marker:text-muted-foreground">
                  <Inline text={l} />
                </li>
              ))}
            </ul>
          ) : (
            <p key={i}>
              {b.lines.map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  <Inline text={l} />
                </Fragment>
              ))}
            </p>
          ),
        )}
    </div>
  );
}

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[(?:session|flag) \d+\])/g;

function Inline({ text }: { text: string }) {
  const { orgId } = useBoard();
  return (
    <>
      {text.split(INLINE).map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return (
            <strong key={i} className="font-semibold">
              <Inline text={part.slice(2, -2)} />
            </strong>
          );
        }
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return (
            <code
              key={i}
              className="rounded bg-muted px-1 py-px font-mono text-[12px]"
            >
              {part.slice(1, -1)}
            </code>
          );
        }
        const ref = /^\[(session|flag) (\d+)\]$/.exec(part);
        if (ref) {
          const [, kind, id] = ref;
          const href =
            kind === "session"
              ? `/orgs/${orgId}/sessions/${id}`
              : `/orgs/${orgId}/flags?flag=${id}`;
          return (
            <Link
              key={i}
              href={href}
              onNavigate={() =>
                window.dispatchEvent(new Event("overlap:close-ask"))
              }
              className={cn(
                "inline-flex items-center gap-0.5 rounded px-1 py-px align-baseline text-[12px] font-medium whitespace-nowrap",
                kind === "session"
                  ? "bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                  : "bg-amber-50 text-amber-800 hover:bg-amber-100",
              )}
            >
              {kind === "flag" && <Flag className="size-3" />}
              {kind === "session" ? `Session ${id}` : `Flag ${id}`}
            </Link>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
