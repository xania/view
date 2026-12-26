// Exercise the same region plans against the reconciler and real DOM siblings.
export const regionTransitions: [string[], string[]][] = [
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
];
export const lengths: Record<string, number> = { a: 2, b: 0, c: 3, d: 1, e: 4 };
