/**
 * Auto-paginating async iterators over the `limit`/`offset` list routes (Decision #12).
 *
 * `for await (const item of paginate(...))` walks pages until a short one. Offset paging
 * on a growing dataset can skip/repeat rows — bound long scans with `since`/`until`
 * for stable results (faza5 § In-depth H).
 */

export async function* paginate<T>(
  fetchPage: (limit: number, offset: number) => Promise<T[]>,
  limit: number,
  startOffset = 0,
): AsyncGenerator<T> {
  let offset = startOffset;
  for (;;) {
    const page = await fetchPage(limit, offset);
    for (const item of page) yield item;
    if (page.length < limit) return;
    offset += page.length;
  }
}
