import { GrainflowMark } from "@/src/components/grainflow-logo";

export default function Loading() {
  return (
    <main className="page-wrap">
      <div className="loading-screen" role="status" aria-live="polite">
        <GrainflowMark size={40} />
        <div>
          <strong>Loading workspace…</strong>
          <p>Fetching live operational data.</p>
        </div>
      </div>
    </main>
  );
}
