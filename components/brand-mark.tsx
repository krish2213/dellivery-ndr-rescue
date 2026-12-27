import { PackageCheck } from "lucide-react";
import { ICON } from "./ui";

export function BrandMark({ title }: { title: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-card bg-primary text-white"><PackageCheck {...ICON} size={18} /></span>
      <h1 className="truncate text-sm font-semibold">{title}</h1>
    </div>
  );
}
