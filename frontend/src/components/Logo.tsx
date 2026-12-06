import { cn } from "@/lib/utils";

// The Overlap mark: two overlapping circles, no face (Venn, the assistant, is the
// version with a face).
export default function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 34 22"
      className={cn("h-5 w-auto", className)}
      aria-hidden
    >
      {/* same colors as Venn; the lens is where the two circles meet */}
      <circle cx="11" cy="11" r="10" fill="#5047dc" />
      <circle cx="23" cy="11" r="10" fill="#3caf68" />
      <path d="M17 3 A10 10 0 0 1 17 19 A10 10 0 0 1 17 3 Z" fill="#04606e" />
    </svg>
  );
}
