import { expect, it } from 'vitest';
import { ForEach, If, useState } from '@xania/reactivity';
import { element as el, mount, nodes } from './dom';

it('wraps adjacent scalar values in a single container without merging text nodes', () => {
  const { root } = mount(el('section', [1, 2]));
  expect(root.children).toHaveLength(1);
  expect(nodes(root.firstChild!)).toEqual(['1', '2']);
});

it('appends text children while retaining existing list slots', () => {
  const items = useState([1, 2]);
  const { root, sandbox } = mount(
    el(
      'p',
      ForEach(items, (item) => item)
    )
  );
  const parent = root.firstChild!;
  const original = Array.from(parent.childNodes);
  expect(nodes(parent)).toEqual(['1', '2']);
  sandbox.update(items, [1, 2, 3]);
  expect(nodes(parent)).toEqual(['1', '2', '3']);
  original.forEach((child, i) => expect(parent.childNodes[i]).toBe(child));
});

it('moves and rebinds child elements using the same item for text and attributes', () => {
  const items = useState([1, 2]);
  const { root, sandbox } = mount(
    el(
      'ul',
      ForEach(items, (item) =>
        el('li', item, { 'data-double': item.map((n) => 2 * n) })
      )
    )
  );
  const list = root.firstElementChild!;
  const second = list.lastChild;
  expect(nodes(list)).toEqual([
    '<li data-double="2">1</li>',
    '<li data-double="4">2</li>',
  ]);
  sandbox.update(items, [2, 3]);
  expect(list.firstChild).toBe(second);
  expect(nodes(list)).toEqual([
    '<li data-double="4">2</li>',
    '<li data-double="6">3</li>',
  ]);
});

it('patches a state after its initially hidden container becomes visible', () => {
  const show = useState(false),
    count = useState(1);
  const { root, sandbox } = mount(
    el('section', [1, If(show, el('b', count)), 3])
  );
  expect(root.innerHTML).toBe('<section>13</section>');
  sandbox.update(show, true);
  expect(root.innerHTML).toBe('<section>1<b>1</b>3</section>');
  sandbox.update(count, 2);
  expect(root.innerHTML).toBe('<section>1<b>2</b>3</section>');
  sandbox.update(show, false);
  expect(root.innerHTML).toBe('<section>13</section>');
});

it('updates shared attributes after removing the first repeated element', () => {
  const items = useState([1, 2, 3]),
    label = useState('old');
  const { root, sandbox } = mount(
    ForEach(items, el('i', undefined, { title: label }))
  );
  const removed = root.firstChild as HTMLElement;
  sandbox.update(items, [2, 3]);
  sandbox.update(label, 'new');
  expect(nodes(root)).toEqual(['<i title="new"></i>', '<i title="new"></i>']);
  expect(removed.title).toBe('old');
});

it('patches two independent lists of elements around a static separator', () => {
  const left = useState([1, 2]),
    right = useState(['a', 'b']);
  const { root, sandbox } = mount([
    'left',
    ForEach(left, (item) => el('i', item)),
    'middle',
    ForEach(right, (item) => el('b', item)),
    'right',
  ]);
  expect(nodes(root)).toEqual([
    'left',
    '<i>1</i>',
    '<i>2</i>',
    'middle',
    '<b>a</b>',
    '<b>b</b>',
    'right',
  ]);
  sandbox.update(left, [3]);
  sandbox.update(right, ['b', 'a', 'c']);
  expect(nodes(root)).toEqual([
    'left',
    '<i>3</i>',
    'middle',
    '<b>b</b>',
    '<b>a</b>',
    '<b>c</b>',
    'right',
  ]);
});

it('reads an outer state as the entire inner template', () => {
  const inner = useState([1]),
    outer = useState(['outer']);
  const { root, sandbox } = mount(
    ForEach(outer, (item) => [ForEach(inner, item)])
  );
  expect(nodes(root)).toEqual(['outer']);
  sandbox.update(outer, ['new']);
  sandbox.update(inner, [1, 2]);
  expect(nodes(root)).toEqual(['new', 'new']);
});

it('removes all children of a parent template with only a nested static list', () => {
  const inner = useState([1]);
  const { root, sandbox } = mount(
    ForEach(useState([1]), [ForEach(inner, 'child')])
  );
  expect(nodes(root)).toEqual(['child']);
  sandbox.update(inner, []);
  expect(nodes(root)).toEqual([]);
});

it('replaces a mapped list on an existing parent without replacing the element', () => {
  const rows = useState([{ id: 1, labels: ['complete', '#1'] }]);
  const { root, sandbox } = mount(
    ForEach(rows, (row) =>
      el(
        'div',
        ForEach(
          row.map((x) => x.labels),
          (x) => x
        ),
        { id: row.map((x) => x.id) }
      )
    )
  );
  const parent = root.firstChild!;
  expect(nodes(parent)).toEqual(['complete', '#1']);
  sandbox.update(rows, [{ id: 1, labels: ['open', 'next'] }]);
  expect(root.firstChild).toBe(parent);
  expect(nodes(parent)).toEqual(['open', 'next']);
});
