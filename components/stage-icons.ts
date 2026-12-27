import { Brain, FileCheck2, Gavel, MessageSquare, UserRound, type LucideIcon } from "lucide-react";
import type { Stage } from "@/lib/view";

export const STAGE_ICONS: Record<Stage, LucideIcon> = { case: MessageSquare, understood: Brain, decided: Gavel, written: FileCheck2, ops: UserRound };
