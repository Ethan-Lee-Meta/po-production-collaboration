import { describe, expect, it, vi } from "vitest";

import { collectCursorPages } from "./pagination.js";

describe("collectCursorPages", () => {
  it("collects every page while preserving the original filters", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({
        items: ["PO-1", "PO-2"],
        nextCursor: "cursor-2",
        total: 3,
      })
      .mockResolvedValueOnce({
        items: ["PO-3"],
        nextCursor: null,
        total: 3,
      });

    const result = await collectCursorPages(
      "/purchase-orders?state=active&limit=2",
      fetchPage,
    );

    expect(fetchPage).toHaveBeenNthCalledWith(
      1,
      "/purchase-orders?state=active&limit=2",
    );
    expect(fetchPage).toHaveBeenNthCalledWith(
      2,
      "/purchase-orders?state=active&limit=2&cursor=cursor-2",
    );
    expect(result).toEqual({
      items: ["PO-1", "PO-2", "PO-3"],
      nextCursor: null,
      total: 3,
    });
  });

  it("uses the loaded item count when an endpoint does not return a total", async () => {
    const result = await collectCursorPages("/items", async () => ({
      items: [1, 2],
      nextCursor: null,
    }));

    expect(result.total).toBe(2);
  });

  it("stops when a server repeats a cursor", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: [1], nextCursor: "same", total: 2 })
      .mockResolvedValueOnce({ items: [2], nextCursor: "same", total: 2 });

    await expect(
      collectCursorPages("/items?limit=1", fetchPage),
    ).rejects.toThrow("分页游标重复");
  });
});
