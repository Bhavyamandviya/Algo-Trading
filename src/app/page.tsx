import { Suspense } from "react";
import AnalyseView from "@/components/AnalyseView";

export default function Page() {
  return (
    <Suspense fallback={<p className="meta">Loading…</p>}>
      <AnalyseView />
    </Suspense>
  );
}
