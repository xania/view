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

interface Region<K> {
  [key: symbol]: K;
  key: K;
  length: number;
}

export function* reconcile<T>(
  next: readonly T[],
  regions: Region<T>[],
  options: { offset: number; length: number; itemKey: symbol }
): Generator<ReconcileOperation<T>, void> {
  let start = 0;
  let offset = options.offset;
  let currentEnd = regions.length;
  let nextEnd = next.length;

  while (
    start < currentEnd &&
    start < nextEnd &&
    regions[start].key === next[start]
  ) {
    const operation = updateIfChanged(regions, next[start], start, offset);
    if (operation) yield operation;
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
      endOffset
    );
    if (operation) yield operation;
  }

  const nextCounts = new Map<T, number>();
  for (let i = start; i < nextEnd; i++) {
    const key = next[i];
    nextCounts.set(key, (nextCounts.get(key) ?? 0) + 1);
  }

  let activeEnd = currentEnd;
  for (let i = currentEnd - 1; i >= start; i--) {
    const { key, length } = regions[i];
    endOffset -= length;
    const count = nextCounts.get(key) ?? 0;
    if (count === 0) {
      regions.splice(i, 1);
      activeEnd--;
      yield { type: 'remove', key, length, index: i, offset: endOffset };
    } else {
      nextCounts.set(key, count - 1);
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
      const operation = updateIfChanged(regions, value, index, offset);
      if (operation) yield operation;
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
    if (from === -1) {
      const region: Region<T> = {
        key,
        length: options.length,
        [options.itemKey]: value,
      };
      regions.splice(index, 0, region);
      activeEnd++;
      yield { type: 'insert', index, offset, value };
    } else {
      const [moved] = regions.splice(from, 1);
      regions.splice(index, 0, moved);
      yield { type: 'move', from, to: index, fromOffset, toOffset: offset };
      const operation = updateIfChanged(regions, value, index, offset);
      if (operation) yield operation;
    }
    offset += regions[index].length;
  }
}

function updateIfChanged<T>(
  current: Region<T>[],
  value: T,
  index: number,
  offset: number
): ReconcileOperation<T> | undefined {
  const key = current[index].key;
  if (key !== value) {
    current[index].key = value;
    return { type: 'update', key, index, offset, value };
  }
}

function findKeyIndex<T>(
  items: readonly Region<T>[],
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
