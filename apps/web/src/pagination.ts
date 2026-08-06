import type { ListResponse } from "./types.js";

export interface CursorPage<T> extends ListResponse<T> {
  total?: number;
}

function pathWithCursor(path: string, cursor: string): string {
  const url = new URL(path, "https://po-flow.local");
  url.searchParams.set("cursor", cursor);
  return `${url.pathname}${url.search}`;
}

export async function collectCursorPages<T>(
  path: string,
  fetchPage: (pagePath: string) => Promise<CursorPage<T>>,
): Promise<CursorPage<T>> {
  const items: T[] = [];
  const seenCursors = new Set<string>();
  let nextPath = path;
  let total: number | undefined;

  for (;;) {
    const page = await fetchPage(nextPath);
    items.push(...page.items);
    if (typeof page.total === "number") total = page.total;

    const cursor = page.nextCursor;
    if (!cursor) {
      return {
        items,
        nextCursor: null,
        total: total ?? items.length,
      };
    }
    if (seenCursors.has(cursor)) {
      throw new Error("分页游标重复，已停止继续读取。请刷新后重试。");
    }
    seenCursors.add(cursor);
    nextPath = pathWithCursor(path, cursor);
  }
}
