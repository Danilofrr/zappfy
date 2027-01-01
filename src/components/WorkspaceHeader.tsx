import type { ReactNode } from "react";
import { ThemeToggle } from "@/lib/theme";

export function ZappfyBrand() {
  return <div className="zappfy-brand flex items-center gap-2.5" aria-label="Zappfy">
    <img src="/logo-bubble.png" alt="" className="h-9 w-9 shrink-0 object-contain" />
    <span className="text-[25px] font-extrabold tracking-[-0.06em] text-foreground">Zapp<span className="text-primary">fy</span></span>
  </div>;
}

export function WorkspaceHeader({ title, subtitle, actions }: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="border-b border-border bg-card/85">
      <div className="mx-auto max-w-[1500px] flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-5">
        <div className="min-w-0">
          <h1 className="text-2xl lg:text-[27px] font-bold tracking-tight leading-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {actions}
          <ThemeToggle className="hidden lg:grid" />
        </div>
      </div>
    </div>
  );
}
