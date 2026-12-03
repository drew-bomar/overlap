import { TriangleAlert } from "lucide-react";

import type { Severity } from "@/lib/board";
import { cn } from "@/lib/utils";

export const SEVERITY_STYLE: Record<
  Severity,
  { badge: string; icon: string; stripe: string; label: string }
> = {
  high: {
    badge: "bg-red-50 text-red-700 ring-red-600/20",
    icon: "text-red-500",
    stripe: "bg-red-500",
    label: "High",
  },
  medium: {
    badge: "bg-amber-50 text-amber-800 ring-amber-600/20",
    icon: "text-amber-500",
    stripe: "bg-amber-400",
    label: "Medium",
  },
  low: {
    badge: "bg-slate-100 text-slate-600 ring-slate-500/15",
    icon: "text-slate-400",
    stripe: "bg-slate-300",
    label: "Low",
  },
};

export default function SeverityBadge({
  severity,
  className,
}: {
  severity: Severity;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium ring-1 ring-inset",
        SEVERITY_STYLE[severity].badge,
        className,
      )}
    >
      <TriangleAlert className="size-3.5" />
      {SEVERITY_STYLE[severity].label}
    </span>
  );
}
