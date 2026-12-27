import { Suspense } from "react";
import { Demo } from "@/components/demo/demo";
import { Skeletons } from "@/components/ui";

export default function Home() {
  return (
    <Suspense fallback={<Skeletons rows={6} label="Loading the demo" />}>
      <Demo />
    </Suspense>
  );
}
