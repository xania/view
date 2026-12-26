import { it, expect } from 'vitest';
import { ForEach, If, useState } from '@xania/reactivity';
import {
  lengths,
  regionTransitions,
} from '../../reactivity/test/reconcile-cases';
import { element as el, mount, nodes } from './dom';

it.each(regionTransitions)(
  'reconciles variable-width DOM siblings: %j -> %j',
  (before, after) => {
    const values = useState(before);
    const footer = useState('old');
    const { root, sandbox } = mount([
      'start',
      ForEach(values, (item) =>
        ForEach(
          item.map((k) => Array.from({ length: lengths[k] }, (_, i) => k + i)),
          (value) => el('b', value)
        )
      ),
      footer,
    ]);
    const expected = (keys: string[]) =>
      keys.flatMap((k) =>
        Array.from({ length: lengths[k] }, (_, i) => '<b>' + k + i + '</b>')
      );
    expect(nodes(root)).toEqual(['start', ...expected(before), 'old']);
    const tail = root.lastChild;
    sandbox.update(values, after);
    sandbox.update(footer, 'new');
    expect(nodes(root)).toEqual(['start', ...expected(after), 'new']);
    expect(root.lastChild).toBe(tail);
  }
);

it.each([
  { before: [], after: [1, 2] },
  { before: [1, 2, 3, 4], after: [2, 5, 4, 1] },
  { before: [1, 2, 3], after: [3, 4, 5, 6] },
  { before: [1, 2, 3], after: [3, 1, 4] },
  { before: [1, 2, 3], after: [3, 1, 2] },
  { before: [1, 2], after: [2, 3] },
  { before: [1, 2, 3], after: [2, 3] },
  { before: [1, 2, 3], after: [] },
])(
  'updates primitive rows in place from $before to $after',
  ({ before, after }) => {
    const rows = useState(before);
    const { root, sandbox } = mount(
      ForEach(rows, (item) =>
        el('span', item, { title: item.map((n) => n * 2) })
      )
    );
    const initial = Array.from(root.children);
    sandbox.update(rows, after);
    expect(nodes(root)).toEqual(
      after.map((n) => '<span title="' + n * 2 + '">' + n + '</span>')
    );
    after.forEach((key, i) => {
      if (before.includes(key))
        expect(root.children[i]).toBe(initial[before.indexOf(key)]);
    });
  }
);

it.each([0, 3])('allocates distinct duplicate regions at width %i', (width) => {
  const key = { name: 'repeat' };
  const rows = useState<(typeof key)[]>([]);
  const visible = useState(width > 0);
  const { root, sandbox } = mount([
    ForEach(rows, (item) =>
      If(
        visible,
        Array.from({ length: 3 }, () =>
          el(
            'i',
            item.map((x) => x.name)
          )
        )
      )
    ),
    'end',
  ]);
  sandbox.update(rows, [key, key]);
  expect(nodes(root)).toEqual([
    ...Array(width * 2).fill('<i>repeat</i>'),
    'end',
  ]);
  // Reveal initially empty regions to check that both clones survived.
  if (!width) sandbox.update(visible, true);
  expect(nodes(root)).toEqual([...Array(6).fill('<i>repeat</i>'), 'end']);
  expect(root.childNodes[0]).not.toBe(root.childNodes[3]);
  const first = root.firstChild;
  sandbox.update(rows, [key]);
  expect(nodes(root)).toEqual([...Array(3).fill('<i>repeat</i>'), 'end']);
  expect(root.firstChild).toBe(first);
});

it('preserves the suffix when inserting a duplicate at the start', () => {
  const rows = useState(['a', 'b']);
  const { root, sandbox } = mount(ForEach(rows, (x) => x));
  const last = root.lastChild;
  sandbox.update(rows, ['b', 'a', 'b']);
  expect(nodes(root)).toEqual(['b', 'a', 'b']);
  expect(root.lastChild).toBe(last);
});

it('moves object keys by identity and detaches only the removed element', () => {
  const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((name) => ({ name }));
  const rows = useState([a, b, c]);
  const { root, sandbox } = mount(
    ForEach(rows, (x) =>
      el(
        'i',
        x.map((v) => v.name)
      )
    )
  );
  const [first, second, third] = Array.from(root.children);
  sandbox.update(rows, [b, c, d, a]);
  expect(root.children[0]).toBe(second);
  expect(root.children[1]).toBe(third);
  expect(root.children[3]).toBe(first);
  expect(root.textContent).toBe('BCDA');
  sandbox.update(rows, [c, d, a]);
  expect(root.contains(second)).toBe(false);
  expect(nodes(root)).toEqual(['<i>C</i>', '<i>D</i>', '<i>A</i>']);
  expect(root.firstChild).toBe(third);
  expect(root.lastChild).toBe(first);
});

it('reuses every slot of a replacement and refreshes its bindings', () => {
  const rows = useState([1, 2, 3]);
  const { root, sandbox } = mount([
    'prefix',
    ForEach(rows, (x) => [el('i', x), x.map((n) => 2 * n), '-']),
  ]);
  const initial = Array.from(root.childNodes);
  sandbox.update(rows, [1, 4, 3]);
  expect(nodes(root)).toEqual([
    'prefix',
    '<i>1</i>',
    '2',
    '-',
    '<i>4</i>',
    '8',
    '-',
    '<i>3</i>',
    '6',
    '-',
  ]);
  initial.forEach((node, i) => expect(root.childNodes[i]).toBe(node));
});
