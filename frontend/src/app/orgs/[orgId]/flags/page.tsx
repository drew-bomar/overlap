import { Suspense } from "react";

import FlagsPage from "@/components/board/FlagsPage";

export default function FlagsRoute() {
  return (
    <Suspense fallback={null}>
      <FlagsPage />
    </Suspense>
  );
}
