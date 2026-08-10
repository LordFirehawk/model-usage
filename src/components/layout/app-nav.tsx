"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const links = [
  { href: "/", label: "Dashboard" },
  { href: "/work/cursor", label: "Cursor" },
  { href: "/pi-agents", label: "PI Agents" },
  { href: "/history", label: "History" },
  { href: "/settings", label: "Settings" },
  { href: "/debug", label: "Debug" },
];

export function AppNav(): React.JSX.Element {
  const pathname = usePathname();

  return (
    <header className="border-b border-border/70 bg-background/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link
          href="/"
          className="flex items-center gap-3 rounded-md outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- local brand mark; avoid next/image cache opacity issues */}
          <img
            src="/brand/mark.png"
            alt=""
            width={40}
            height={40}
            className="size-10 shrink-0 object-contain"
          />
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">
              Local only · 127.0.0.1
            </p>
            <h1 className="font-heading text-xl font-semibold tracking-tight">
              AI Capacity
            </h1>
          </div>
        </Link>
        <nav className="flex flex-wrap gap-1">
          {links.map((link) => {
            const active =
              pathname === link.href ||
              (link.href !== "/" && pathname.startsWith(link.href));
            return (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors",
                  active
                    ? "bg-secondary text-secondary-foreground"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                )}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
