import { expect, it } from 'vitest';
import { ForEach, If, useState } from '@xania/reactivity';
import { renderDOM } from '../lib';
import { mount, mountAsync, element as el, nodes } from './dom';

it('streams a list before a pending separator and finds the next list after growth', async () => {
  const root = document.createElement('div');
  const left = useState(['a']),
    right = useState(['b']);
  let release!: (value: string) => void;
  const separator = new Promise<string>((resolve) => {
    release = resolve;
  });
  const rendering = renderDOM(
    [
      ForEach(left, (item) => item),
      separator,
      ForEach(right, (item) => item),
      'end',
    ],
    root
  );
  expect(nodes(root)).toEqual(['a']);
  release('|');
  const sandbox = await rendering;
  expect(nodes(root)).toEqual(['a', '|', 'b', 'end']);
  await sandbox.update(left, ['a', 'c']);
  await sandbox.update(right, ['updated']);
  expect(nodes(root)).toEqual(['a', 'c', '|', 'updated', 'end']);
});

it('resolves an asynchronous item mapping for each clone', async () => {
  const { root } = await mountAsync(
    ForEach(useState([1, 2, 3]), (item) => item.map(async (n) => n * 2))
  );
  expect(nodes(root)).toEqual(['2', '4', '6']);
});

it('awaits promised list bodies, item properties and shared state', async () => {
  const label = useState(Promise.resolve('123'));
  const { root, sandbox } = await mountAsync(
    Promise.resolve(
      ForEach(useState([1, 2, 3]), (item) =>
        el('i', label, { title: Promise.resolve(item) })
      )
    )
  );
  expect(nodes(root)).toEqual([
    '<i title="1">123</i>',
    '<i title="2">123</i>',
    '<i title="3">123</i>',
  ]);
  await sandbox.update(label, Promise.resolve('456'));
  expect(nodes(root)).toEqual([
    '<i title="1">456</i>',
    '<i title="2">456</i>',
    '<i title="3">456</i>',
  ]);
});

it('waits for replacements and insertions before patching the footer', async () => {
  const rows = useState([1]);
  let release!: (value: number) => void;
  const pending = new Promise<number>((resolve) => {
    release = resolve;
  });
  const { root, sandbox } = await mountAsync([
    ForEach(rows, (row) =>
      el(
        'i',
        row.map((n) => (n === 2 ? pending : Promise.resolve(n)))
      )
    ),
    rows.map((items) => items.length),
  ]);
  const patch = sandbox.update(rows, [2, 3]);
  expect(nodes(root)).toEqual(['<i>1</i>', '1']);
  release(2);
  await patch;
  expect(nodes(root)).toEqual(['<i>2</i>', '<i>3</i>', '2']);
});

it('awaits external patches on every item and adjacent text', async () => {
  const label = useState('old');
  const { root, sandbox } = await mountAsync([
    ForEach(
      useState([1, 2]),
      el(
        'p',
        label.map(async (x) => x)
      )
    ),
    label,
  ]);
  await sandbox.update(label, 'new');
  expect(nodes(root)).toEqual(['<p>new</p>', '<p>new</p>', 'new']);
});

it('rejects a failed item initializer without appending a partial clone', async () => {
  const rows = useState<number[]>([]);
  const failure = new Error('item failed');
  const { root, sandbox } = mount([
    ForEach(rows, (row) =>
      el(
        'i',
        row.map(() => Promise.reject(failure))
      )
    ),
    'end',
  ]);
  await expect(sandbox.update(rows, [1])).rejects.toBe(failure);
  expect(nodes(root)).toEqual(['end']);
});

it('updates a nested async list and its sibling from independent states', async () => {
  const status = useState('ready');
  const todos = useState([{ title: 'one', comments: ['first', 'second'] }]);
  const { root, sandbox } = await mountAsync([
    el(
      'header',
      status.map(async (x) => 'status:' + x)
    ),
    ForEach(todos, (todo) =>
      el('article', [
        todo.map(async (t) => t.title.toUpperCase()),
        ForEach(
          todo.map((t) => t.comments),
          (comment) =>
            el(
              'b',
              comment.map(async (x) => '#' + x)
            )
        ),
      ])
    ),
  ]);
  expect(nodes(root)).toEqual([
    '<header>status:ready</header>',
    '<article>ONE<b>#first</b><b>#second</b></article>',
  ]);
  await sandbox.update(todos, [
    { title: 'two', comments: [] },
    { title: 'three', comments: ['third'] },
  ]);
  await sandbox.update(status, 'done');
  expect(nodes(root)).toEqual([
    '<header>status:done</header>',
    '<article>TWO</article>',
    '<article>THREE<b>#third</b></article>',
  ]);
});

// The combined JSON scenario is driven directly by state changes here.
it('keeps async header, nested conditionals and repeated children consistent through hide, clear and refill', async () => {
  const count = useState(1),
    status = useState(Promise.resolve('ready'));
  const visible = useState(true),
    details = useState(true);
  const initial = [
    { id: 1, title: 'first', comments: ['alpha', 'beta'] },
    { id: 2, title: 'second', comments: [] },
  ];
  const rows = useState(initial);
  const { root, sandbox } = await mountAsync(
    Promise.resolve(
      el(
        'main',
        [
          el('header', [
            count,
            '/',
            count.map((n) => n * 2),
            '/',
            status.map(async (v) => 'status:' + v),
          ]),
          'before',
          null,
          If(
            visible,
            el(
              'section',
              ForEach(rows, (row) =>
                el(
                  'article',
                  [
                    'row-start',
                    If(
                      details,
                      el(
                        'aside',
                        ForEach(
                          row.map((item) => item.comments),
                          (comment) =>
                            el(
                              'i',
                              comment.map(async (value) => value),
                              { title: comment.map((x) => '#' + x) }
                            )
                        )
                      )
                    ),
                    'row-end',
                  ],
                  {
                    id: row.map((r) => r.id),
                    title: row.map(async (r) => r.title.toUpperCase()),
                    'data-count': count,
                    'data-size': row.map((r) => r.comments.length),
                  }
                )
              )
            )
          ),
          undefined,
          'after',
        ],
        { title: Promise.resolve('Nested demo') }
      )
    )
  );
  const main = root.querySelector('main')!;
  const board = main.querySelector('section');
  expect(main.title).toBe('Nested demo');
  function check(
    items: typeof initial,
    n: number,
    label: string,
    shown = true,
    expanded = true
  ) {
    expect(main.querySelector('header')!.textContent).toBe(
      [n, 2 * n, 'status:' + label].join('/')
    );
    expect(main.childNodes[1].nodeValue).toBe('before');
    expect(main.lastChild!.nodeValue).toBe('after');
    expect(main.childNodes.length).toBe(shown ? 4 : 3);
    expect(main.querySelector('section')).toBe(shown ? board : null);
    if (!shown) return;
    const articles = main.querySelectorAll('article');
    expect(articles).toHaveLength(items.length);
    items.forEach((item, index) => {
      const article = articles[index];
      expect(article.id).toBe(String(item.id));
      expect(article.title).toBe(item.title.toUpperCase());
      expect(article.dataset.count).toBe(String(n));
      expect(article.dataset.size).toBe(String(item.comments.length));
      const comments = item.comments
        .map((x) => '<i title="#' + x + '">' + x + '</i>')
        .join('');
      const body = expanded ? ['<aside>' + comments + '</aside>'] : [];
      expect(nodes(article)).toEqual(['row-start', ...body, 'row-end']);
    });
  }
  check(initial, 1, 'ready');
  await sandbox.update(count, 2);
  check(initial, 2, 'ready');
  await sandbox.update(status, Promise.resolve('busy'));
  check(initial, 2, 'busy');
  await sandbox.update(details, false);
  check(initial, 2, 'busy', true, false);
  await sandbox.update(details, true);
  check(initial, 2, 'busy');
  const next = [
    initial[1],
    { id: 3, title: 'third', comments: ['gamma'] },
    initial[0],
  ];
  await sandbox.update(rows, next);
  check(next, 2, 'busy');
  await sandbox.update(visible, false);
  check(next, 2, 'busy', false);
  await sandbox.update(rows, []);
  await sandbox.update(count, 3);
  check([], 3, 'busy', false);
  await sandbox.update(visible, true);
  check([], 3, 'busy');
  const refill = [{ id: 4, title: 'fourth', comments: ['delta', 'epsilon'] }];
  await sandbox.update(rows, refill);
  check(refill, 3, 'busy');
});
