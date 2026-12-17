/** Text matching for the name filters: case and accents are ignored, so "ete" finds "Été". */

/** Returns text in lowercase with its accents stripped, for comparing names as a person reads them. */
export function foldForSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
}

/** Reports whether name contains query, ignoring case, accents and the spaces around query. An empty query matches. */
export function nameMatches(name: string, query: string): boolean {
  const wanted = foldForSearch(query.trim());
  return !wanted || foldForSearch(name).includes(wanted);
}
