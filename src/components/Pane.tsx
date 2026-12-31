import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** The strip at the top of a pane, holding its title and buttons */
export function PaneHeader({ className, ...props }: ComponentProps<"header">) {
  return <header className={cn("flex h-[34px] shrink-0 items-center gap-0.5 pr-1.5 pl-3", className)} {...props} />;
}

export function PaneTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("flex-1 truncate text-xs font-semibold text-muted-foreground", className)} {...props} />;
}
