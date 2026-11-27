import { Suspense } from "react";

import JoinOrg from "./JoinOrg";

export default function JoinPage() {
  return (
    <Suspense fallback={<p className="p-6">Loading...</p>}>
      <JoinOrg />
    </Suspense>
  );
}
