import { describe, expect, it } from 'vitest';
import { reconcile, type ReconcileOperation } from '../lib/core/reconcile';

const itemKey = Symbol('item');

describe('reconcile', () => {
  it('creates insert operations for each item in an initial list', () => {
    const regions = createRegions<number>();
    const operations = [];
    for (const operation of reconcile([1, 2], regions, {
      length: 1,
      offset: 0,
      itemKey,
    })) {
      operations.push(operation);
      applyOperation([], operation);
    }
    expect(operations).toEqual([
      { type: 'insert', index: 0, offset: 0, value: 1 },
      { type: 'insert', index: 1, offset: 1, value: 2 },
    ]);
  });

  it.each([
    [[], ['a', 'b', 'c']],
    [
      ['a', 'b'],
      ['e', 'a'],
    ],
    [
      ['a', 'b', 'c'],
      ['e', 'a', 'e'],
    ],
    [['a', 'b', 'c'], ['e']],
    [
      ['a', 'b'],
      ['e', 'd', 'c'],
    ],
    [['a', 'b', 'c'], []],
    [
      ['a', 'b', 'c', 'd'],
      ['a', 'e', 'b', 'c', 'd'],
    ],
    [
      ['a', 'b', 'c', 'd'],
      ['d', 'e', 'b', 'a'],
    ],
    [
      ['a', 'b', 'c', 'd'],
      ['a', 'c', 'b', 'd'],
    ],
    [
      ['a', 'b', 'a', 'c'],
      ['c', 'a', 'e', 'a'],
    ],
  ])('reconciles variable length regions: %j -> %j', (prev, next) => {
    const lengths: Record<string, number> = { a: 2, b: 0, c: 3, d: 1, e: 4 };
    const regions = prev.map((key) => ({ key, length: lengths[key] }));
    const target = prev.slice();
    const current: { key: string; length: number; [key: symbol]: string }[] =
      regions.map((region) => ({ ...region }));
    const offsetAt = (index: number) =>
      10 +
      current.slice(0, index).reduce((sum, region) => sum + region.length, 0);

    for (const operation of reconcile(next, regions, {
      length: 4,
      offset: 10,
      itemKey,
    })) {
      if (operation.type === 'move') {
        expect(operation.fromOffset).toBe(offsetAt(operation.from));
        expect(operation.toOffset).toBe(offsetAt(operation.to));
        const [region] = current.splice(operation.from, 1);
        current.splice(operation.to, 0, region);
      } else {
        expect(operation.offset).toBe(offsetAt(operation.index));
        if (operation.type === 'insert') {
          current.splice(operation.index, 0, {
            key: operation.value,
            length: 4,
            [itemKey]: operation.value,
          });
        } else if (operation.type === 'update') {
          expect(operation.key).toBe(current[operation.index].key);
          current[operation.index].key = operation.value;
          current[operation.index][itemKey] = operation.value;
        } else if (operation.type === 'remove') {
          current.splice(operation.index, 1);
        }
      }
      if (operation.type === 'remove') {
        expect(operation.key).toBe(target[operation.index]);
        expect(operation.length).toBe(lengths[target[operation.index]]);
      }
      applyOperation(target, operation);
    }

    expect(target).toEqual(next);
    expect(regions).toEqual(current);
  });

  it.each([0, 3])(
    'creates distinct regions with template length %i',
    (length) => {
      const key = { id: 1 };
      const regions = createRegions<typeof key>();
      const operations = Array.from(
        reconcile([key, key], regions, { length, offset: 0, itemKey })
      );

      expect(operations).toEqual([
        { type: 'insert', index: 0, offset: 0, value: key },
        { type: 'insert', index: 1, offset: length, value: key },
      ]);
      expect(regions).toEqual([
        { key, length, [itemKey]: key },
        { key, length, [itemKey]: key },
      ]);
      expect(regions[0]).not.toBe(regions[1]);
      expect(regions[0].key).toBe(key);
      expect(regions[0][itemKey]).toBe(key);
      expect(regions[1][itemKey]).toBe(key);
    }
  );

  it('updates a replacement in place with its region length and offset', () => {
    const regions = createRegions([1, 2, 3]);
    regions[0].length = 2;
    regions[1].length = 3;
    const region = regions[1];
    expect(
      Array.from(
        reconcile([1, 4, 3], regions, { length: 9, offset: 10, itemKey })
      )
    ).toEqual([{ type: 'update', key: 2, value: 4, index: 1, offset: 12 }]);
    expect(regions[1]).toBe(region);
    expect(region).toEqual({ key: 4, length: 3, [itemKey]: 4 });
  });

  it('transforms primitive arrays with indexed operations', () => {
    const prev = [1, 2, 3, 4];
    const next = [2, 5, 4, 1];
    const target = prev.slice();
    const regions = createRegions(prev);

    applyOperations(
      target,
      reconcile(next, regions, { length: 1, offset: 0, itemKey })
    );

    expect(target).toEqual(next);
    expect(regions.map((region) => region.key)).toEqual(next);
  });

  it('transforms object arrays by identity', () => {
    const a = { id: 1, value: 'a' };
    const b = { id: 2, value: 'b' };
    const c = { id: 3, value: 'c' };
    const d = { id: 4, value: 'd' };
    const next = [b, c, d, a];
    const target = [a, b, c];
    const regions = createRegions(target);

    applyOperations(
      target,
      reconcile(next, regions, { length: 1, offset: 0, itemKey })
    );

    expect(target).toEqual(next);
    expect(regions.map((region) => region.key)).toEqual(next);
  });

  it('does not move preserved suffix values into the middle', () => {
    const prev = ['a', 'b'];
    const next = ['b', 'a', 'b'];
    const target = prev.slice();
    const regions = createRegions(prev);

    applyOperations(
      target,
      reconcile(next, regions, { length: 1, offset: 0, itemKey })
    );

    expect(target).toEqual(next);
    expect(regions.map((region) => region.key)).toEqual(next);
  });

  it('returns one operation at a time', () => {
    const regions = createRegions<number>();
    const operations = reconcile([1, 2], regions, {
      length: 1,
      offset: 0,
      itemKey,
    });

    expect(operations.next().value).toEqual({
      type: 'insert',
      index: 0,
      offset: 0,
      value: 1,
    });
    expect(regions.map((region) => region.key)).toEqual([1]);

    expect(operations.next().value).toEqual({
      type: 'insert',
      index: 1,
      offset: 1,
      value: 2,
    });
    expect(regions.map((region) => region.key)).toEqual([1, 2]);
    expect(operations.next()).toEqual({ value: undefined, done: true });
  });

  it('includes the removed region key by identity', () => {
    const key = { id: 1 };
    const regions = [{ key, length: 3 }];

    expect(
      Array.from(reconcile([], regions, { length: 1, offset: 0, itemKey }))
    ).toEqual([{ type: 'remove', key, length: 3, index: 0, offset: 0 }]);
  });

  it('includes the region key before an update replaces it', () => {
    const regions = createRegions([1, 2]);
    const operations = reconcile([2, 1], regions, {
      length: 1,
      offset: 0,
      itemKey,
    });

    expect(operations.next().value).toEqual({
      type: 'move',
      from: 1,
      to: 0,
      fromOffset: 1,
      toOffset: 0,
    });
    // A caller can change the moved region while the generator is suspended.
    regions[0].key = 3;
    expect(operations.next().value).toEqual({
      type: 'update',
      key: 3,
      index: 0,
      offset: 0,
      value: 2,
    });
    expect(regions[0].key).toBe(2);
    expect(operations.next().done).toBe(true);
  });

  it('continues reconciling from its internal state', () => {
    const regions = createRegions([1, 2, 3]);
    const target = [1, 2, 3];
    const next = [3, 1, 4];
    const operations = reconcile(next, regions, {
      length: 1,
      offset: 0,
      itemKey,
    });

    applyOperations(target, operations);

    expect(target).toEqual(next);
    expect(regions.map((region) => region.key)).toEqual(next);
  });
});

function createRegions<T>(values: T[] = []) {
  return values.map((key): { key: T; length: number; [key: symbol]: T } => ({
    key,
    length: 1,
  }));
}

function applyOperations<T>(
  target: T[],
  operations: Generator<ReconcileOperation<T>, void>
) {
  for (const operation of operations) {
    applyOperation(target, operation);
  }
}

function applyOperation<T>(target: T[], operation: ReconcileOperation<T>) {
  switch (operation.type) {
    case 'insert':
      target.splice(operation.index, 0, operation.value);
      break;
    case 'remove':
      target.splice(operation.index, 1);
      break;
    case 'move': {
      const [value] = target.splice(operation.from, 1);
      target.splice(operation.to, 0, value);
      break;
    }
    case 'update':
      target[operation.index] = operation.value;
      break;
  }
}
