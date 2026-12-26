import { it, expect } from 'vitest';
import { ForEach, useState } from '@xania/reactivity';
import { element as el, mount, mountAsync, nodes } from './dom';

it.each([
  {
    position: 'at the root',
    view: ForEach(useState([1, 2, 3]), '-'),
    html: '---',
  },
  {
    position: 'between siblings',
    view: [1, ForEach(useState([1, 2, 3]), '-'), 2],
    html: '1---2',
  },
  {
    position: 'inside an element',
    view: el('p', [1, ForEach(useState([1, 2, 3]), '-'), 2]),
    html: '<p>1---2</p>',
  },
  {
    position: 'without items',
    view: ['before', ForEach(useState([]), '-'), 'after'],
    html: 'beforeafter',
  },
  {
    position: 'inside a list',
    view: ForEach(useState([1, 2]), ['row', ForEach(useState([1, 2]), '-')]),
    html: 'row--row--',
  },
])('renders static templates $position synchronously', ({ view, html }) => {
  const root = document.createElement('div');
  root.append('root');
  mount(view, root);
  expect(root.innerHTML).toBe('root' + html);
});

it('grows a static template and removes its last initial item', () => {
  const rows = useState([1, 2]);
  const { root, sandbox } = mount(ForEach(rows, '-'));
  sandbox.update(rows, [1, 2, 3]);
  expect(nodes(root)).toEqual(['-', '-', '-']);
  sandbox.update(rows, []);
  expect(nodes(root)).toEqual([]);
});

it('renders item values and multiple mappings synchronously', () => {
  const rows = useState([1, 2, 3]);
  const { root } = mount(
    ForEach(rows, (x) => [
      x,
      el(
        'i',
        x.map((n) => n * 3),
        { title: x.map((n) => n * 2) }
      ),
    ])
  );
  expect(nodes(root)).toEqual([
    '1',
    '<i title="2">3</i>',
    '2',
    '<i title="4">6</i>',
    '3',
    '<i title="6">9</i>',
  ]);
});

it.each([false, true])(
  'patches sibling item mappings from one state (async=%s)',
  async (promised) => {
    const rows = useState([1]);
    const result = (n: number) => (promised ? Promise.resolve(n) : n);
    const { root, sandbox } = await mountAsync(
      ForEach(rows, (x) =>
        el('i', undefined, {
          double: x.map((n) => result(n * 2)),
          triple: x.map((n) => result(n * 3)),
        })
      )
    );
    expect(root.innerHTML).toBe('<i double="2" triple="3"></i>');
    await sandbox.update(rows, [2]);
    expect(root.innerHTML).toBe('<i double="4" triple="6"></i>');
  }
);

it.each([0, 2])(
  'uses the latest external state for every insertion with %i initial rows',
  (size) => {
    const rows = useState([1, 2].slice(0, size));
    const label = useState('old');
    const { root, sandbox } = mount(ForEach(rows, label));
    sandbox.update(label, 'new');
    expect(nodes(root)).toEqual(Array(size).fill('new'));
    sandbox.update(rows, [1, 2, 3]);
    expect(nodes(root)).toEqual(['new', 'new', 'new']);
  }
);

it('keeps separate external bindings in adjacent lists', () => {
  const rows = useState([1, 2]),
    a = useState(1),
    b = useState(2);
  const { root, sandbox } = mount([ForEach(rows, a), ForEach(rows, b)]);
  sandbox.update(a, 456);
  expect(nodes(root)).toEqual(['456', '456', '2', '2']);
  sandbox.update(b, 45);
  expect(nodes(root)).toEqual(['456', '456', '45', '45']);
});

it.each([false, true])(
  'patches adjacent foreach siblings (same source=%s)',
  (shared) => {
    const left = useState([1, 2]),
      right = shared ? left : useState([1, 2]);
    const { root, sandbox } = mount([ForEach(left, '-'), ForEach(right, '+')]);
    sandbox.update(left, [1, 2, 3]);
    expect(nodes(root)).toEqual(
      shared ? ['-', '-', '-', '+', '+', '+'] : ['-', '-', '-', '+', '+']
    );
  }
);

it('patches a middle binding using only predecessor widths', () => {
  const left = useState(['a']),
    right = useState(['x']),
    middle = useState('old');
  const { root, sandbox } = mount([
    ForEach(left, (x) => x),
    middle,
    ForEach(right, (x) => x),
  ]);
  sandbox.update(middle, 'new');
  expect(nodes(root)).toEqual(['a', 'new', 'x']);
  sandbox.update(left, []);
  sandbox.update(right, ['x', 'y']);
  sandbox.update(middle, 'first');
  expect(nodes(root)).toEqual(['first', 'x', 'y']);
});

it('patches a list-derived footer after reconciliation', () => {
  const rows = useState(['a']);
  const { root, sandbox } = mount([
    ForEach(rows, (x) => x),
    rows.map((xs) => xs.length),
  ]);
  sandbox.update(rows, ['a', 'b']);
  expect(nodes(root)).toEqual(['a', 'b', '2']);
  sandbox.update(rows, []);
  expect(nodes(root)).toEqual(['0']);
});

it('refreshes a list source read from its own template', () => {
  const rows = useState([1]);
  const { root, sandbox } = mount(
    ForEach(
      rows,
      rows.map((items) => items.length)
    )
  );
  expect(nodes(root)).toEqual(['1']);
  sandbox.update(rows, [2, 3]);
  expect(nodes(root)).toEqual(['2', '2']);
  sandbox.update(rows, [4]);
  expect(nodes(root)).toEqual(['1']);
});

it('restores the parent offset after patching every item', () => {
  const rows = useState(['a', 'b']),
    label = useState('old');
  const { root, sandbox } = mount(['start', ForEach(rows, label), label]);
  sandbox.update(label, 'new');
  expect(nodes(root)).toEqual(['start', 'new', 'new', 'new']);
  sandbox.update(rows, []);
  sandbox.update(label, 'empty');
  expect(nodes(root)).toEqual(['start', 'empty']);
});

it('updates element and flattened siblings after growth and shrinkage', () => {
  const rows = useState(['a']),
    label = useState('old');
  const { root, sandbox } = mount([
    ForEach(rows, (x) => x),
    el('i', label),
    [label],
  ]);
  const element = root.firstElementChild,
    text = root.lastChild;
  sandbox.update(rows, ['a', 'b']);
  expect(nodes(root)).toEqual(['a', 'b', '<i>old</i>', 'old']);
  sandbox.update(label, 'grown');
  expect(nodes(root)).toEqual(['a', 'b', '<i>grown</i>', 'grown']);
  sandbox.update(rows, []);
  sandbox.update(label, 'empty');
  expect(nodes(root)).toEqual(['<i>empty</i>', 'empty']);
  expect(root.firstChild).toBe(element);
  expect(root.lastChild).toBe(text);
});

it('keeps separate nested regions for every parent', () => {
  const rows = useState([['a'], ['b']]);
  const { root, sandbox } = mount(
    ForEach(rows, (row) =>
      el(
        'p',
        ForEach(row, (item) => el('i', item))
      )
    )
  );
  expect(nodes(root)).toEqual(['<p><i>a</i></p>', '<p><i>b</i></p>']);
  sandbox.update(rows, [['c', 'd'], []]);
  expect(nodes(root)).toEqual(['<p><i>c</i><i>d</i></p>', '<p></p>']);
});

it('updates kitchensink item bindings and nested labels from the outer item', () => {
  const todos = useState([
    { id: 1, title: 'Wire state', done: true, labels: ['complete', '#1'] },
  ]);
  const { root, sandbox } = mount(
    ForEach(todos, (todo) =>
      el(
        'li',
        [
          todo.map((t) => t.title),
          ForEach(
            todo.map((t) => t.labels),
            (label) => el('b', label)
          ),
        ],
        { id: todo.map((t) => t.id), 'data-done': todo.map((t) => t.done) }
      )
    )
  );
  expect(root.innerHTML).toBe(
    '<li id="1" data-done="true">Wire state<b>complete</b><b>#1</b></li>'
  );
  sandbox.update(todos, [
    { id: 2, title: 'Render templates', done: false, labels: ['open', '#2'] },
    { id: 3, title: 'Review', done: true, labels: [] },
  ]);
  expect(nodes(root)).toEqual([
    '<li id="2" data-done="false">Render templates<b>open</b><b>#2</b></li>',
    '<li id="3" data-done="true">Review</li>',
  ]);
});

it('reads the outer item in nested flattened templates on initial render', () => {
  const { root } = mount(
    ForEach(useState([1, 2]), (x) => [x, ForEach(useState([1]), [x, '-'])])
  );
  expect(nodes(root)).toEqual(['1', '1', '-', '2', '2', '-']);
});

it('removes an initially rendered nested static item', () => {
  const nested = useState([1]);
  const { root, sandbox } = mount(
    ForEach(useState(['a', 'b']), (x) => [x, ForEach(nested, '-')])
  );
  expect(nodes(root)).toEqual(['a', '-', 'b', '-']);
  sandbox.update(nested, []);
  expect(nodes(root)).toEqual(['a', 'b']);
});

it('updates shared nested lists through parent reorders, removal and refill', () => {
  const parents = useState([1, 2]),
    items = useState([1]);
  const { root, sandbox } = mount(
    ForEach(parents, (parent) =>
      ForEach(items, (item) => el('i', [parent, ':', item]))
    )
  );
  const pairs = () => Array.from(root.children, (node) => node.textContent);
  expect(pairs()).toEqual(['1:1', '2:1']);
  sandbox.update(items, [2, 3]);
  expect(pairs()).toEqual(['1:2', '1:3', '2:2', '2:3']);
  sandbox.update(parents, [2, 3, 1]);
  expect(pairs()).toEqual(['2:2', '2:3', '3:2', '3:3', '1:2', '1:3']);
  sandbox.update(items, []);
  expect(nodes(root)).toEqual([]);
  sandbox.update(parents, [3]);
  sandbox.update(items, [4]);
  expect(pairs()).toEqual(['3:4']);
});

it('tracks flattened nested list widths across replacements and siblings', () => {
  const rows = useState([[1], [2, 3]]),
    footer = useState('old');
  const { root, sandbox } = mount([
    ForEach(rows, (row) => ForEach(row, (x) => x)),
    footer,
  ]);
  expect(nodes(root)).toEqual(['1', '2', '3', 'old']);
  sandbox.update(rows, [[4, 5, 6], [], [7, 8]]);
  sandbox.update(footer, 'new');
  expect(nodes(root)).toEqual(['4', '5', '6', '7', '8', 'new']);
  sandbox.update(rows, [[9], [10]]);
  expect(nodes(root)).toEqual(['9', '10', 'new']);
  sandbox.update(rows, []);
  expect(nodes(root)).toEqual(['new']);
});

it('initializes sibling lists from current state in new and moved parents', () => {
  const parents = useState(['A', 'B']),
    source = useState({ values: [1] });
  const items = source.map((x) => x.values);
  const { root, sandbox } = mount(
    ForEach(parents, (parent) => [
      parent,
      ForEach(items, (x) => x),
      '|',
      ForEach(items, (x) => x),
    ])
  );
  expect(root.textContent).toBe('A1|1B1|1');
  sandbox.update(source, { values: [2, 3] });
  sandbox.update(parents, ['B', 'C', 'A']);
  expect(root.textContent).toBe('B23|23C23|23A23|23');
  sandbox.update(source, { values: [4] });
  expect(root.textContent).toBe('B4|4C4|4A4|4');
});
