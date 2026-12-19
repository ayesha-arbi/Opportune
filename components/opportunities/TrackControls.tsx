"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authHeader } from "@/lib/supabase/client";
import { StatusStubSelect } from "@/components/common/StatusStub";
import type { TrackerStatus } from "@/types/database";

/**
 * Save button / status selector for an opportunity detail page. Writes go
 * through /api/tracker so validation and applied_at bookkeeping stay
 * server-side.
 */
export function TrackControls({
  opportunityId,
  initialStatus,
}: {
  opportunityId: string;
  initialStatus?: TrackerStatus | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<TrackerStatus | null>(
    initialStatus ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = async (next: TrackerStatus) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/tracker", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await authHeader()),
        },
        body: JSON.stringify({ opportunity_id: opportunityId, status: next }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? "Could not update tracker");
      }
      setStatus(next);
      router.refresh();
    } catch (updateError) {
      setError(
        updateError instanceof Error ? updateError.message : "Could not update",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-3">
      {status ? (
        <StatusStubSelect
          status={status}
          disabled={busy}
          onChange={(next) => void update(next)}
        />
      ) : (
        <button
          type="button"
          onClick={() => void update("saved")}
          disabled={busy}
          className="h-10 rounded-full bg-text-primary px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#2A2A2A] disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save to tracker"}
        </button>
      )}
      {error ? (
        <span className="text-xs text-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
