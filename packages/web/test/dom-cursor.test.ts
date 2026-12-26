import { it, expect } from 'vitest';
import { If, ForEach, children, type, useState } from '@xania/reactivity';
import { renderDOM } from '../lib/render';

it('flattens nested arrays and counts live template widths after moves', async () => {
  const root = document.createElement('div');
  root.append('prefix');
  const rows = useState(['a', 'b']);
  const tail = useState('end');
  const sandbox = await renderDOM(
    [
      [
        ':',
        [ForEach(rows, (item) => [[{ [type]: 'i', [children]: item }], '-'])],
      ],
      tail,
    ],
    root
  );
  expect(root.textContent).toBe('prefix:a-b-end');
  const second = root.lastElementChild;
  await sandbox.update(rows, ['b', 'a', 'c']);
  expect(root.firstElementChild).toBe(second);
  expect(root.textContent).toBe('prefix:b-a-c-end');
  await sandbox.update(rows, []);
  await sandbox.update(tail, '!');
  expect(root.textContent).toBe('prefix:!');
});

it('keeps hidden fragment contents independent for cloned rows', async () => {
  const root = document.createElement('div');
  const rows = useState(['a', 'b']);
  const show = useState(false);
  const sandbox = await renderDOM(
    [ForEach(rows, (item) => If(show, [[item], '!'])), 'end'],
    root
  );
  expect(root.textContent).toBe('end');
  await sandbox.update(show, true);
  expect(root.textContent).toBe('a!b!end');
  await sandbox.update(show, false);
  await sandbox.update(rows, ['c', 'd', 'e']);
  await sandbox.update(show, true);
  expect(root.textContent).toBe('c!d!e!end');
});

it('updates element attributes and text independently', async () => {
  const root = document.createElement('div');
  const label = useState('old');
  const sandbox = await renderDOM(
    { [type]: 'span', title: label, [children]: ['x', [label]] },
    root
  );
  const text = root.firstElementChild!.lastChild;
  await sandbox.update(label, 'new');
  expect(root.firstElementChild!.getAttribute('title')).toBe('new');
  expect(root.firstElementChild!.lastChild).toBe(text);
  expect(root.textContent).toBe('xnew');
});

it('commits each initialized item in order during rendering and updates', async () => {
  const root = document.createElement('div');
  const rows = useState(['a', 'b']);
  let resume!: (value: string) => void;
  const view = [
    ForEach(rows, (item) => [
      '(',
      item.map((v) =>
        v === 'a'
          ? v
          : new Promise<string>((resolve) => {
              resume = resolve;
            })
      ),
      ')',
    ]),
    '!',
  ];
  const pending = renderDOM(view, root);
  expect(root.textContent).toBe('(a)');
  resume('b');
  const sandbox = await pending;
  expect(root.textContent).toBe('(a)(b)!');
  const patch = sandbox.update(rows, ['a', 'b', 'c']);
  expect(root.textContent).toBe('(a)(b)!');
  resume('c');
  await patch;
  expect(root.textContent).toBe('(a)(b)(c)!');
});
