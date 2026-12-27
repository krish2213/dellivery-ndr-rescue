import type { Metadata } from "next";
import { Suspense } from "react";
import { Console } from "@/components/ops/console";
import { Skeletons } from "@/components/ui";

export const metadata: Metadata = { title: "Ops console", robots: { index: false } };

/** A static shell. Every piece of data comes from /api/ops, which checks the sign-in. */
export default function OpsPage() {
  return (
    <Suspense fallback={<Skeletons rows={6} label="Loading the console" />}>
      <Console />
    </Suspense>
  );
}
