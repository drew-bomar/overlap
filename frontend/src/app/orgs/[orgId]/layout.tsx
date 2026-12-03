import { Suspense } from "react";

import { BoardProvider } from "@/components/board/BoardProvider";
import OrgHeader from "@/components/board/OrgHeader";

// Every org page shares one live board connection and the app header.
export default function OrgLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="h-14 border-b" />}>
      <BoardProvider>
        <OrgHeader />
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </BoardProvider>
    </Suspense>
  );
}
