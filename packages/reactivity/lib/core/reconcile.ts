export interface ReconcileOptions<T, K = T> {
  key?: (item: T) => K;
}

export type ReconcileOperation<T = any> =
  | {
      type: 'insert';
      index: number;
      offset: number;
      value: T;
    }
  | {
      type: 'remove';
      key: T;
      length: number;
      index: number;
      offset: number;
    }
  | {
      type: 'move';
      from: number;
      to: number;
      fromOffset: number;
      toOffset: number;
    }
  | {
      type: 'update';
      key: T;
      index: number;
      offset: number;
      value: T;
    };

interface ItemFrame<K> {
  [key: symbol]: K;
  key: K;
  length: number;
}

export function reconcile<T>(
  next: readonly T[],
  regions: ItemFrame<T>[],
  options: { offset: number; length: number; itemKey: symbol }
): ReconcileOperation<T>[] {
  const operations: ReconcileOperation<T>[] = [];
  let start = 0;
  let offset = options.offset;
  let currentEnd = regions.length;
  let nextEnd = next.length;

  while (
    start < currentEnd &&
    start < nextEnd &&
    regions[start].key === next[start]
  ) {
    const operation = updateIfChanged(
      regions,
      next[start],
      start,
      offset,
      options.itemKey
    );
    if (operation) operations.push(operation);
    offset += regions[start].length;
    start++;
  }

  let endOffset = offset;
  for (let i = start; i < currentEnd; i++) {
    endOffset += regions[i].length;
  }

  while (
    start < currentEnd &&
    start < nextEnd &&
    regions[currentEnd - 1].key === next[nextEnd - 1]
  ) {
    currentEnd--;
    nextEnd--;
    endOffset -= regions[currentEnd].length;
    const operation = updateIfChanged(
      regions,
      next[nextEnd],
      currentEnd,
      endOffset,
      options.itemKey
    );
    if (operation) operations.push(operation);
  }

  const nextCounts = new Map<T, number>();
  for (let i = start; i < nextEnd; i++) {
    const key = next[i];
    nextCounts.set(key, (nextCounts.get(key) ?? 0) + 1);
  }

  // Reserve unmatched regions for new values before removing surplus regions.
  const unmatched: ItemFrame<T>[] = [];
  for (let i = currentEnd - 1; i >= start; i--) {
    const region = regions[i];
    const count = nextCounts.get(region.key) ?? 0;
    if (count > 0) nextCounts.set(region.key, count - 1);
    else unmatched.push(region);
  }
  const missing = Array.from(nextCounts.values()).reduce(
    (sum, count) => sum + count,
    0
  );
  const reusable = new Set(unmatched.slice(0, missing));
  const surplus = new Set(unmatched.slice(missing));

  let activeEnd = currentEnd;
  for (let i = currentEnd - 1; i >= start; i--) {
    const { key, length } = regions[i];
    endOffset -= length;
    if (surplus.has(regions[i])) {
      regions.splice(i, 1);
      activeEnd--;
      operations.push({
        type: 'remove',
        key,
        length,
        index: i,
        offset: endOffset,
      });
    }
  }

  for (let index = start; index < nextEnd; index++) {
    const value = next[index];
    const key = value;
    const currentKey =
      index < activeEnd && regions[index] !== undefined
        ? regions[index].key
        : undefined;

    if (currentKey === key) {
      const operation = updateIfChanged(
        regions,
        value,
        index,
        offset,
        options.itemKey
      );
      if (operation) operations.push(operation);
      offset += regions[index].length;
      continue;
    }

    const { index: from, offset: fromOffset } = findKeyIndex(
      regions,
      key,
      index + 1,
      activeEnd,
      offset + (index < activeEnd ? regions[index].length : 0)
    );
    if (from === -1 && reusable.size > 0) {
      let replacement = index;
      let replacementOffset = offset;
      while (replacement < activeEnd && !reusable.has(regions[replacement])) {
        replacementOffset += regions[replacement].length;
        replacement++;
      }
      const [region] = regions.splice(replacement, 1);
      regions.splice(index, 0, region);
      reusable.delete(region);
      if (replacement !== index) {
        operations.push({
          type: 'move',
          from: replacement,
          to: index,
          fromOffset: replacementOffset,
          toOffset: offset,
        });
      }
      const operation = updateIfChanged(
        regions,
        value,
        index,
        offset,
        options.itemKey
      );
      if (operation) operations.push(operation);
    } else if (from === -1) {
      const region: ItemFrame<T> = {
        key,
        length: options.length,
        [options.itemKey]: value,
      };
      regions.splice(index, 0, region);
      activeEnd++;
      operations.push({ type: 'insert', index, offset, value });
    } else {
      const [moved] = regions.splice(from, 1);
      regions.splice(index, 0, moved);
      operations.push({
        type: 'move',
        from,
        to: index,
        fromOffset,
        toOffset: offset,
      });
      const operation = updateIfChanged(
        regions,
        value,
        index,
        offset,
        options.itemKey
      );
      if (operation) operations.push(operation);
    }
    offset += regions[index].length;
  }
  return operations;
}

function updateIfChanged<T>(
  current: ItemFrame<T>[],
  value: T,
  index: number,
  offset: number,
  itemKey: symbol
): ReconcileOperation<T> | undefined {
  const key = current[index].key;
  if (key !== value) {
    current[index].key = value;
    current[index][itemKey] = value;
    return { type: 'update', key, index, offset, value };
  }
}

function findKeyIndex<T>(
  items: readonly ItemFrame<T>[],
  key: T,
  start: number,
  end: number,
  offset: number
) {
  for (let i = start; i < end; i++) {
    if (items[i].key === key) {
      return { index: i, offset };
    }
    offset += items[i].length;
  }
  return { index: -1, offset };
}
