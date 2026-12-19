/** Splits views between the ones shown as tabs, at most max, and the ones left for a menu. The selected view always has
 *  a tab: when it comes after the first max, it takes the last one's place. */
export function splitTabs<T>(views: T[], selected: T | null, max: number): { tabs: T[]; overflow: T[] } {
  let tabs = views.slice(0, max);
  if (selected !== null && !tabs.includes(selected)) tabs = [...tabs.slice(0, max - 1), selected];
  return { tabs, overflow: views.filter((view) => !tabs.includes(view)) };
}
