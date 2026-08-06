export const DOCUMENT_SELECTION_PAGE_SIZE = 50;

export interface DocumentSelectionPage<T> {
  from: number;
  items: T[];
  page: number;
  pageCount: number;
  to: number;
  total: number;
}

export function documentSelectionPage<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize = DOCUMENT_SELECTION_PAGE_SIZE,
): DocumentSelectionPage<T> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const pageCount = Math.max(1, Math.ceil(items.length / safePageSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage)), pageCount);
  const start = (page - 1) * safePageSize;
  const pageItems = items.slice(start, start + safePageSize);
  return {
    from: pageItems.length > 0 ? start + 1 : 0,
    items: pageItems,
    page,
    pageCount,
    to: start + pageItems.length,
    total: items.length,
  };
}

export function updateDocumentSelection(
  selected: ReadonlySet<string>,
  ids: readonly string[],
  checked: boolean,
): Set<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  return next;
}

export function selectAllDocumentResults(
  ids: readonly string[],
): Set<string> {
  return new Set(ids);
}
