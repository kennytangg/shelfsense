"use client";
import { Bell, CircleHelp, LogOut, Rows3 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { restockingItems } from "./dashboard-alerts";
import { Brand } from "./shelf-ui";
import { useOverview } from "./use-overview";

const LINKS = [
  { href: "/", label: "Shelves", icon: Rows3 },
  { href: "/alerts", label: "Alerts", icon: Bell },
  { href: "/help", label: "Help", icon: CircleHelp },
];

const ITEM =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 py-2 text-muted-foreground underline-offset-4 hover:underline lg:justify-start lg:px-3";

const isCurrent = (href: string, pathname: string) =>
  href === "/"
    ? pathname === "/" || pathname.startsWith("/shelves/")
    : pathname === href;

function Navigation({ pathname }: { pathname: string }) {
  const { data } = useOverview();
  const open = data ? restockingItems(data.shelves).length : 0;
  return (
    <nav
      className="grid w-full grid-cols-2 gap-1 min-[440px]:grid-cols-4 lg:flex lg:flex-1 lg:flex-col"
      aria-label="Main navigation"
    >
      {LINKS.map(({ href, label, icon: Icon }) => (
        <Link
          className={`${ITEM} aria-[current=page]:bg-secondary aria-[current=page]:font-bold aria-[current=page]:text-foreground`}
          key={href}
          href={href}
          aria-current={isCurrent(href, pathname) ? "page" : undefined}
        >
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          {label}
          {href === "/alerts" && open > 0 && (
            <span
              aria-hidden="true"
              className="text-xs font-normal tabular-nums lg:ml-auto"
            >
              {open}
            </span>
          )}
        </Link>
      ))}
      <form method="post" action="/api/session" className="grid lg:mt-auto">
        <input type="hidden" name="intent" value="logout" />
        <button className={`${ITEM} cursor-pointer`}>
          <LogOut aria-hidden="true" className="size-4 shrink-0" />
          Sign out
        </button>
      </form>
    </nav>
  );
}

export function Workspace({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const wide =
    pathname === "/" ||
    pathname === "/alerts" ||
    pathname.startsWith("/shelves/");
  if (pathname === "/login")
    return (
      <main id="main-content" className="px-4 py-8">
        {children}
      </main>
    );
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[14rem_minmax(0,1fr)]">
      <a
        className="fixed -top-24 left-5 z-50 rounded-lg bg-card p-3 focus:top-3"
        href="#main-content"
      >
        Skip to content
      </a>
      <header className="flex flex-col items-start gap-3 border-b px-4 py-4 text-sm sm:px-8 lg:sticky lg:top-0 lg:h-dvh lg:gap-8 lg:border-r lg:border-b-0 lg:bg-card lg:px-3 lg:py-6">
        <Link href="/" aria-label="ShelfSense home" className="lg:px-3">
          <Brand />
        </Link>
        <Navigation pathname={pathname} />
      </header>
      <div className="min-w-0 px-4 pt-6 pb-12 sm:px-8 lg:pt-10">
        <main
          id="main-content"
          className={
            wide
              ? "collection-page mx-auto min-w-0 max-w-6xl"
              : "reading-container mx-auto min-w-0 max-w-[44rem]"
          }
          tabIndex={-1}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
