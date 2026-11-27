import { Suspense } from "react";

import OrgSettings from "./OrgSettings";

export default function OrgPage() {
  return (
    <Suspense fallback={<p className="p-6">Loading...</p>}>
      <OrgSettings />
    </Suspense>
  );
}
