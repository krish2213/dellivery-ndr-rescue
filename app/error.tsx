"use client";
import { TriangleAlert } from "lucide-react";
import { Button, Empty } from "@/components/ui";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <Empty icon={TriangleAlert} title="This page stopped working">
        Nothing you confirmed is lost.
        <span className="mt-3 block"><Button kind="primary" onClick={() => retry()}>Try again</Button></span>
      </Empty>
    </main>
  );
}
