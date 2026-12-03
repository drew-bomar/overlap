import { ACTIVITY_LABEL, type Activity } from "@/lib/board";
import { cn } from "@/lib/utils";

const STYLE: Record<Activity, string> = {
  editing: "bg-green-50 text-green-700 ring-green-600/15",
  testing: "bg-indigo-50 text-indigo-700 ring-indigo-600/15",
  running: "bg-slate-100 text-slate-700 ring-slate-500/15",
  reading: "bg-sky-50 text-sky-700 ring-sky-600/15",
  pushing: "bg-violet-50 text-violet-700 ring-violet-600/15",
  thinking: "bg-amber-50 text-amber-700 ring-amber-600/15",
  idle: "bg-neutral-100 text-neutral-600 ring-neutral-500/10",
  ended: "bg-transparent text-neutral-500 ring-neutral-300",
};

export default function ActivityPill({
  activity,
  className,
}: {
  activity: Activity;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-md px-2 text-xs font-medium ring-1 ring-inset",
        STYLE[activity],
        className,
      )}
    >
      {ACTIVITY_LABEL[activity]}
    </span>
  );
}
