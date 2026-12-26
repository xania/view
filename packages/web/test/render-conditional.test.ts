import { expect, it } from 'vitest';
import { If, ForEach, useState } from '@xania/reactivity';
import { renderDOM } from '../lib';
import { element as el, mount, mountAsync, nodes } from './dom';

it.each([true, false])(
  'renders a synchronous branch (initial=%s)',
  (initial) => {
    const visible = useState(initial);
    const { root, sandbox } = mount(If(visible, 'body'));
    expect(nodes(root)).toEqual(initial ? ['body'] : []);
    sandbox.update(visible, !initial);
    expect(nodes(root)).toEqual(initial ? [] : ['body']);
  }
);

it.each([true, false])(
  'updates detached text and element attributes (initial=%s)',
  (initial) => {
    const visible = useState(initial);
    const label = useState('before');
    const { root, sandbox } = mount(
      If(visible, [label, el('output', ['ready', label], { title: label })])
    );
    const element = root.lastChild;
    sandbox.update(visible, false);
    sandbox.update(label, 'after');
    expect(nodes(root)).toEqual([]);
    sandbox.update(visible, true);
    expect(nodes(root)).toEqual([
      'after',
      '<output title="after">readyafter</output>',
    ]);
    if (initial) expect(root.lastChild).toBe(element);
  }
);

it('restores nested updates while the outer branch is hidden', () => {
  const outer = useState(false),
    inner = useState(false),
    value = useState('before');
  const { root, sandbox } = mount(
    If(outer, el('section', If(inner, value), { title: value }))
  );
  sandbox.update(value, 'after');
  sandbox.update(inner, true);
  expect(nodes(root)).toEqual([]);
  sandbox.update(outer, true);
  expect(root.innerHTML).toBe('<section title="after">after</section>');
});

it.each([false, true])(
  'restores distinct hidden item values (async=%s)',
  async (promised) => {
    const visible = useState(false);
    const { root, sandbox } = await mountAsync(
      ForEach(useState(['a', 'b']), (item) =>
        el(
          'span',
          If(
            visible,
            item.map((v) => (promised ? Promise.resolve(v) : v))
          )
        )
      )
    );
    expect(nodes(root)).toEqual(['<span></span>', '<span></span>']);
    await sandbox.update(visible, true);
    expect(nodes(root)).toEqual(['<span>a</span>', '<span>b</span>']);
  }
);

it('renders item state in a visible conditional template', () => {
  const { root } = mount(
    ForEach(useState(['a']), (item) => el('p', If(useState(true), item)))
  );
  expect(root.innerHTML).toBe('<p>a</p>');
});

it('toggles sibling regions independently for every flattened item', () => {
  const first = useState(false),
    second = useState(true);
  const { root, sandbox } = mount(
    ForEach(useState(['a', 'b']), (item) => [
      If(
        first,
        item.map((v) => '1' + v)
      ),
      If(
        second,
        item.map((v) => '2' + v)
      ),
      'end',
    ])
  );
  expect(nodes(root)).toEqual(['2a', 'end', '2b', 'end']);
  sandbox.update(first, true);
  expect(nodes(root)).toEqual(['1a', '2a', 'end', '1b', '2b', 'end']);
  sandbox.update(second, false);
  expect(nodes(root)).toEqual(['1a', 'end', '1b', 'end']);
  sandbox.update(first, false);
  expect(nodes(root)).toEqual(['end', 'end']);
  sandbox.update(second, true);
  expect(nodes(root)).toEqual(['2a', 'end', '2b', 'end']);
});

it('keeps a footer in place while a hidden list changes width', () => {
  const show = useState(true),
    rows = useState([1]),
    footer = useState('old');
  const { root, sandbox } = mount([
    'start',
    If(
      show,
      ForEach(rows, (item) => item)
    ),
    el('footer', footer),
  ]);
  const tail = root.lastChild;
  sandbox.update(rows, [1, 2, 3]);
  sandbox.update(show, false);
  expect(nodes(root)).toEqual(['start', '<footer>old</footer>']);
  sandbox.update(rows, [4, 5]);
  sandbox.update(footer, 'hidden');
  expect(nodes(root)).toEqual(['start', '<footer>hidden</footer>']);
  sandbox.update(show, true);
  sandbox.update(footer, 'shown');
  expect(nodes(root)).toEqual(['start', '4', '5', '<footer>shown</footer>']);
  expect(root.lastChild).toBe(tail);
});

it('resolves adjacent lists, conditionals and their footer at live offsets', () => {
  const left = useState(['a']),
    right = useState(['x']),
    first = useState(false),
    second = useState(true),
    footer = useState('old');
  const { root, sandbox } = mount([
    ForEach(left, (item) => item),
    If(first, 'first'),
    If(second, 'second'),
    ForEach(right, (item) => item),
    el('footer', footer),
  ]);
  const tail = root.lastChild;
  sandbox.update(left, ['a', 'b']);
  sandbox.update(first, true);
  sandbox.update(second, false);
  sandbox.update(right, ['y', 'z']);
  sandbox.update(footer, 'new');
  expect(nodes(root)).toEqual([
    'a',
    'b',
    'first',
    'y',
    'z',
    '<footer>new</footer>',
  ]);
  expect(root.lastChild).toBe(tail);
});

it('reconciles zero-width conditional items between static siblings', () => {
  const rows = useState([1, 2, 3]);
  const { root, sandbox } = mount([
    'before',
    ForEach(rows, (item) =>
      If(
        item.map((n) => n % 2 === 1),
        item
      )
    ),
    'after',
  ]);
  expect(nodes(root)).toEqual(['before', '1', '3', 'after']);
  sandbox.update(rows, [2, 5, 4, 1, 7]);
  expect(nodes(root)).toEqual(['before', '5', '1', '7', 'after']);
  sandbox.update(rows, []);
  expect(nodes(root)).toEqual(['before', 'after']);
});

it('streams the ready prefix of a visible region', async () => {
  const root = document.createElement('div');
  let release!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    release = resolve;
  });
  const rendering = renderDOM(If(useState(true), ['first', pending]), root);
  expect(nodes(root)).toEqual(['first']);
  release('second');
  await rendering;
  expect(nodes(root)).toEqual(['first', 'second']);
});

it('renders two lists inside a conditional and a mixed element sibling', () => {
  const show = useState(true);
  const { root, sandbox } = mount([
    'start',
    If(show, [
      'items',
      ForEach(useState([1, 2]), (x) => el('i', x)),
      ForEach(useState(['a', 'b']), (x) => el('b', x)),
    ]),
    If(
      show,
      el(
        'output',
        useState(2).map((n) => 'count:' + n)
      )
    ),
    'end',
  ]);
  expect(root.innerHTML).toBe(
    'startitems<i>1</i><i>2</i><b>a</b><b>b</b><output>count:2</output>end'
  );
  sandbox.update(show, false);
  expect(nodes(root)).toEqual(['start', 'end']);
});
