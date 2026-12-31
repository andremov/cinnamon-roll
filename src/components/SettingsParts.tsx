import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A titled block of settings, ruled off from the block above it */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="max-w-[520px] not-first:mt-6 not-first:border-t not-first:border-hairline not-first:pt-5">
      <h3 className="mb-2.5 text-[13px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

export function SettingsText({ className, ...props }: ComponentProps<"p">) {
  return (
    <p className={cn("mb-2.5 text-[12.5px] leading-[1.55] wrap-anywhere text-muted-foreground", className)} {...props} />
  );
}

/** A quieter note under a control */
export function SettingsNote({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("mt-2 text-xs leading-[1.45] text-faint", className)} {...props} />;
}

export function SettingsList({ className, ...props }: ComponentProps<"ul">) {
  return <ul className={cn("mb-2.5", className)} {...props} />;
}

export function SettingsListItem({ className, ...props }: ComponentProps<"li">) {
  return (
    <li
      className={cn(
        "flex items-center justify-between gap-3 border-b border-hairline py-2 text-[12.5px] wrap-anywhere",
        className
      )}
      {...props}
    />
  );
}

/** One setting on a line: its name on the left, its control on the right */
export function SettingsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-h-10 items-center justify-between gap-4 border-b border-hairline text-[12.5px] text-muted-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}
