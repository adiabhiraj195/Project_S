"use client";

import { useParams } from "next/navigation";
import { AppShell } from "../../../components/AppShell";
import { useRequireAuth } from "../../../components/AuthProvider";
import { StoryCreationStudio } from "../../../components/studio/StoryCreationStudio";

export default function StudioSessionPage() {
  const { user, loading } = useRequireAuth();
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId;

  return (
    <AppShell>
      {loading || !user || !sessionId ? (
        <div className="h-[70dvh] animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
      ) : (
        <StoryCreationStudio sessionId={sessionId} />
      )}
    </AppShell>
  );
}
