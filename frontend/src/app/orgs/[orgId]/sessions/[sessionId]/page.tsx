import { Suspense } from "react";

import TurnReplay from "@/components/board/TurnReplay";

export default function TurnReplayPage() {
  return (
    <Suspense fallback={null}>
      <TurnReplay />
    </Suspense>
  );
}
