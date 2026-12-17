"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brand } from "./shelf-ui";
import { useOverview } from "./use-overview";
import { useLocationHash } from "./use-location-hash";
import { problemItems, restockingItems } from "./dashboard-alerts";
export function Workspace({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const shelves = useOverview().data?.shelves ?? [];
  const attention =
    restockingItems(shelves).length + problemItems(shelves).length;
  const isCollection = pathname === "/";
  const hash = useLocationHash();
  const onAlerts = isCollection && hash === "#alerts";
  const isCurrent = (href: string) => {
    if (href === "/#alerts") return onAlerts;
    if (href === "/")
      return (isCollection && !onAlerts) || pathname.startsWith("/shelves/");
    return pathname === href;
  };
  return (
    <div className="mx-auto max-w-[90rem] px-4 pb-12 sm:px-8">
      <a
        className="fixed -top-24 left-5 z-50 rounded-lg bg-card p-3 focus:top-3"
        href="#main-content"
      >
        Skip to content
      </a>
      <header className="mb-6 flex flex-col items-start justify-between gap-3 border-b py-4 text-sm sm:flex-row sm:items-center sm:py-6">
        <Link href="/" aria-label="ShelfSense home">
          <Brand />
        </Link>
        <nav
          className="grid w-full grid-cols-3 gap-3 sm:flex sm:w-auto"
          aria-label="Main navigation"
        >
          {[
            ["/", "Shelves"],
            ["/#alerts", "Alerts"],
            ["/help", "Help"],
          ].map(([href, label]) => (
            <Link
              className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 py-2 text-muted-foreground underline-offset-4 hover:underline aria-[current=page]:bg-secondary sm:aria-[current=page]:bg-transparent aria-[current=page]:font-bold aria-[current=page]:text-foreground aria-[current=page]:underline"
              key={href}
              href={href}
              aria-current={isCurrent(href) ? "page" : undefined}
              onClick={(event) => {
                // Link drops navigations that only add or remove the hash.
                const modified =
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey;
                const hashOnly =
                  isCollection && !window.location.search && href !== "/help";
                if (modified || !hashOnly) return;
                event.preventDefault();
                if (window.location.hash !== (href === "/" ? "" : "#alerts"))
                  window.history.pushState(null, "", href);
                if (href === "/") window.scrollTo(0, 0);
                else document.getElementById("alerts")?.scrollIntoView();
              }}
            >
              {label}
              {label === "Alerts" && attention > 0 && (
                <span className="ml-2 rounded-full bg-destructive px-2 text-xs leading-5 text-white tabular-nums">
                  {attention}
                  <span className="sr-only"> alerts and problems</span>
                </span>
              )}
            </Link>
          ))}
        </nav>
      </header>
      <main
        id="main-content"
        className={
          isCollection || pathname.startsWith("/shelves/")
            ? "collection-page mx-auto min-w-0 max-w-6xl"
            : "reading-container mx-auto min-w-0 max-w-[44rem]"
        }
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  );
}
