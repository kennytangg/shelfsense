/** What the dashboard's alerts panel lists, and which of those alerts are new. Pure. */
import type { OverviewShelf, OverviewZone } from "./api-client";
import { shelfPresentation } from "./shelf-presentation";

export type RestockingItem = {
  key: string;
  shelfId: string;
  /** Null for a Low or Empty reading whose task was closed by a past restock report. */
  alertId: string | null;
  zoneId: string;
  title: string;
  severity: string;
  /** How stocked the zone read, when its latest valid reading has that severity. */
  percent: number | null;
  firstDetected: string | null;
  lastDetected: string | null;
  href: string;
};
export type ProblemItem = {
  shelfId: string;
  title: string;
  label: string;
  detail: string | null;
  href: string;
  /** What the button that deals with this problem says. */
  action: string;
};

function restockingItem(
  shelf: OverviewShelf,
  zone: OverviewZone,
): RestockingItem[] {
  const alert = zone.active_alert;
  const severity = alert?.severity ?? zone.classification;
  if (severity !== "Low" && severity !== "Empty") return [];
  return [
    {
      key: alert?.id ?? zone.id,
      shelfId: shelf.id,
      alertId: alert?.id ?? null,
      zoneId: zone.id,
      title:
        shelf.zones.length > 1 ? `${shelf.name} · ${zone.name}` : shelf.name,
      severity,
      percent: zone.classification === severity ? zone.percent_of_full : null,
      firstDetected: alert?.first_detected_at ?? null,
      lastDetected: alert?.last_detected_at ?? zone.checked_at,
      href: shelfPresentation(shelf).href,
    },
  ];
}

const rank = (item: RestockingItem) => (item.severity === "Empty" ? 0 : 1);
const time = (value: string | null) => (value ? Date.parse(value) : 0);

export function restockingItems(
  shelves: readonly OverviewShelf[],
): RestockingItem[] {
  return shelves
    .flatMap((shelf) =>
      shelf.zones.flatMap((zone) => restockingItem(shelf, zone)),
    )
    .sort(
      (a, b) =>
        rank(a) - rank(b) || time(b.lastDetected) - time(a.lastDetected),
    );
}

function misplacedItem(shelf: OverviewShelf): ProblemItem[] {
  const zones = shelf.zones.filter((zone) => zone.misplaced);
  if (!zones.length) return [];
  return [
    {
      shelfId: shelf.id,
      title: shelf.name,
      label: "Possible misplaced items",
      detail:
        shelf.zones.length > 1
          ? zones.map((zone) => zone.name).join(", ")
          : null,
      href: `/shelves/${shelf.id}?arrangement=1`,
      action: "Review items",
    },
  ];
}

export function problemItems(shelves: readonly OverviewShelf[]): ProblemItem[] {
  return shelves.flatMap((shelf) => {
    const { exception, href, action } = shelfPresentation(shelf);
    const photo: ProblemItem[] = exception
      ? [
          {
            shelfId: shelf.id,
            title: shelf.name,
            label: exception,
            detail: shelf.setup_outdated ? null : shelf.last_error,
            href,
            action,
          },
        ]
      : [];
    return [...photo, ...misplacedItem(shelf)];
  });
}

/** Severity by alert id, as of one dashboard update. */
export type AlertSnapshot = ReadonlyMap<string, string>;

export function alertSnapshot(items: readonly RestockingItem[]): AlertSnapshot {
  return new Map(
    items.flatMap((item) =>
      item.alertId ? [[item.alertId, item.severity] as const] : [],
    ),
  );
}

/** Alerts raised, or worsened to Empty, since `previous`. Nothing is new on first load. */
export function newAlerts(
  previous: AlertSnapshot | null,
  items: readonly RestockingItem[],
): RestockingItem[] {
  if (!previous) return [];
  return items.filter((item) => {
    if (!item.alertId) return false;
    const before = previous.get(item.alertId);
    return !before || (before === "Low" && item.severity === "Empty");
  });
}

const problemKey = (item: ProblemItem) => `${item.shelfId}:${item.label}`;

export function problemKeys(
  items: readonly ProblemItem[],
): ReadonlySet<string> {
  return new Set(items.map(problemKey));
}

/** Problems that appeared since `previous`. Nothing is new on first load. */
export function newProblems(
  previous: ReadonlySet<string> | null,
  items: readonly ProblemItem[],
): ProblemItem[] {
  if (!previous) return [];
  return items.filter((item) => !previous.has(problemKey(item)));
}

/** Everything wrong with one shelf, and the single next step for it. */
export type PriorityEntry = {
  shelfId: string;
  name: string;
  problems: ProblemItem[];
  restocking: RestockingItem[];
  action: string;
  href: string;
};

function priority(entry: PriorityEntry) {
  if (entry.problems.length) return 0;
  return entry.restocking.some((item) => item.severity === "Empty") ? 1 : 2;
}

/** One entry per shelf that needs attention: problems first, then Empty, then Low. */
export function priorityList(
  shelves: readonly { id: string; name: string }[],
  restocking: readonly RestockingItem[],
  problems: readonly ProblemItem[],
): PriorityEntry[] {
  return shelves
    .flatMap((shelf) => {
      const own = {
        problems: problems.filter((item) => item.shelfId === shelf.id),
        restocking: restocking.filter((item) => item.shelfId === shelf.id),
      };
      const [problem] = own.problems,
        [task] = own.restocking;
      if (!problem && !task) return [];
      return [
        {
          shelfId: shelf.id,
          name: shelf.name,
          ...own,
          action: problem?.action ?? "Check stock",
          href: problem?.href ?? task.href,
        },
      ];
    })
    .sort((a, b) => priority(a) - priority(b));
}
