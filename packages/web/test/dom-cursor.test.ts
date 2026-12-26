import { it, expect } from 'vitest';
import { If, ForEach, children, type, useState } from '@xania/reactivity';
import { renderDOM } from '../lib/render';

it('distinguishes boolean HTML attributes from ARIA and data values', async () => {
  const root = document.createElement('div');
  const active = useState(false);
  const sandbox = await renderDOM(
    {
      [type]: 'button',
      disabled: active,
      hidden: false,
      'aria-pressed': active,
      'data-active': active,
      [children]: 0,
    },
    root
  );
  const button = root.querySelector('button')!;
  expect(button.textContent).toBe('0');
  expect(button.hidden).toBe(false);
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(button.dataset.active).toBe('false');
  await sandbox.update(active, true);
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  await sandbox.update(active, false);
  expect(button.hasAttribute('disabled')).toBe(false);
});

it('patches live form controls after the user edits them', async () => {
  const root = document.createElement('div');
  const label = useState('before');
  const checked = useState(false);
  const sandbox = await renderDOM(
    [
      { [type]: 'input', value: label },
      { [type]: 'textarea', value: label },
      { [type]: 'input', type: 'checkbox', checked },
      {
        [type]: 'select',
        value: label,
        [children]: [
          { [type]: 'option', value: 'after', [children]: 'After' },
          { [type]: 'option', value: 'before', [children]: 'Before' },
        ],
      },
    ],
    root
  );
  const input = root.querySelector('input')!;
  const textarea = root.querySelector('textarea')!;
  const checkbox = root.querySelector<HTMLInputElement>(
    'input[type=checkbox]'
  )!;
  const select = root.querySelector('select')!;
  expect(select.value).toBe('before');
  input.value = textarea.value = 'edited';
  checkbox.checked = false;
  await sandbox.update(label, 'after');
  await sandbox.update(checked, true);
  expect(input.value).toBe('after');
  expect(textarea.value).toBe('after');
  expect(select.value).toBe('after');
  expect(checkbox.checked).toBe(true);
});

it('preserves the selected value when instantiating a template', async () => {
  const root = document.createElement('div');
  const rows = useState([1]);
  const choice = useState('b');
  const template = {
    [type]: 'select',
    value: choice,
    [children]: [
      { [type]: 'option', value: 'a', [children]: 'A' },
      { [type]: 'option', value: 'b', [children]: 'B' },
    ],
  };
  const sandbox = await renderDOM(ForEach(rows, template), root);
  expect(root.querySelector('select')!.value).toBe('b');
  await sandbox.update(choice, 'a');
  await sandbox.update(rows, [1, 2]);
  expect(Array.from(root.querySelectorAll('select'), (s) => s.value)).toEqual([
    'a',
    'a',
  ]);
});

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
