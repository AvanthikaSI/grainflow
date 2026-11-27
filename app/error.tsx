"use client";

import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="page-wrap">
      <div className="setup-banner" role="alert">
        <span className="setup-icon" aria-hidden="true"><AlertTriangle size={20} /></span>
        <div>
          <strong>Something went wrong</strong>
          <p>{error.message || "The workspace could not be loaded."}</p>
        </div>
        <button type="button" className="primary-button" onClick={reset}>Try again</button>
      </div>
    </main>
  );
}
