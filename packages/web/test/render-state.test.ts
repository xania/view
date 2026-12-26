import { it, expect } from 'vitest';
import { useState, ForEach, If } from '@xania/reactivity';
import { element as el, mount, mountAsync, nodes } from './dom';

it.each([
  { name: 'literal', view: 'sample view', html: 'sample view' },
  {
    name: 'typed object',
    view: el('section', undefined, { value: 1 }),
    html: '<section value="1"></section>',
  },
  {
    name: 'static children',
    view: el('div', ['a', null, 0, undefined, ['b']]),
    html: '<div>a0b</div>',
  },
  { name: 'empty children', view: el('div', []), html: '<div></div>' },
  { name: 'nested empty arrays', view: ['a', [], [[], ['b']]], html: 'ab' },
  {
    name: 'scalar property',
    view: el('output', undefined, { messages: 123 }),
    html: '<output messages="123"></output>',
  },
])(
  'constructs $name synchronously without retaining patches',
  ({ view, html }) => {
    const { root, sandbox } = mount(view);
    expect(root.innerHTML).toBe(html);
    expect(sandbox.patches.size).toBe(0);
  }
);

it('preserves adjacent slots when flattening literal arrays', () => {
  const { root } = mount(['a', ['b', 0, ''], ['c']]);
  expect(nodes(root)).toEqual(['a', 'b', '0', '', 'c']);
});

it('renders a promised declaration', async () => {
  const { root } = await mountAsync(Promise.resolve('sample view'));
  expect(nodes(root)).toEqual(['sample view']);
});

it.each([false, true])(
  'updates direct and derived state in text and single children (promised=%s)',
  async (promised) => {
    const x = useState(2);
    const view = [
      'state: ',
      x,
      el('b', x),
      x.map((n) => n + 1),
      x.map((n) => n * 3),
    ];
    const { root, sandbox } = promised
      ? await mountAsync(Promise.resolve(view))
      : mount(view);
    expect(nodes(root)).toEqual(['state: ', '2', '<b>2</b>', '3', '6']);
    const text = root.querySelector('b')!.firstChild;
    await sandbox.update(x, promised ? Promise.resolve(4) : 4);
    expect(nodes(root)).toEqual(['state: ', '4', '<b>4</b>', '5', '12']);
    expect(root.querySelector('b')!.firstChild).toBe(text);
  }
);

it('reads one state in promised properties and nested promised children', async () => {
  const x = useState(1);
  const { root, sandbox } = await mountAsync([
    'state: ',
    x,
    el('p', Promise.resolve(el('i', x, { title: Promise.resolve(x) })), {
      title: Promise.resolve(x),
    }),
  ]);
  expect(root.innerHTML).toBe('state: 1<p title="1"><i title="1">1</i></p>');
  await sandbox.update(x, 2);
  expect(root.innerHTML).toBe('state: 2<p title="2"><i title="2">2</i></p>');
});

it('composes promised state and async derivations', async () => {
  const source = useState(Promise.resolve(1));
  const derived = source.map((n) => n + 1).map((n) => Promise.resolve(n * 2));
  const { root, sandbox } = await mountAsync([source, '-', derived]);
  expect(nodes(root)).toEqual(['1', '-', '4']);
  await sandbox.update(source, Promise.resolve(3));
  expect(nodes(root)).toEqual(['3', '-', '8']);
});

it.each([false, true])(
  'updates separate sibling attributes and text mappings (async summary=%s)',
  async (asyncSummary) => {
    const count = useState(2);
    const summary = count.map((n) =>
      asyncSummary ? Promise.resolve('count:' + n) : 'count:' + n
    );
    const doubled = count.map((n) => n * 2);
    const { root, sandbox } = await mountAsync([
      el('output', undefined, { title: summary, 'data-double': doubled }),
      count.map(async (n) => n * 2),
      summary,
    ]);
    expect(nodes(root)).toEqual([
      '<output title="count:2" data-double="4"></output>',
      '4',
      'count:2',
    ]);
    await sandbox.update(count, 3);
    expect(nodes(root)).toEqual([
      '<output title="count:3" data-double="6"></output>',
      '6',
      'count:3',
    ]);
  }
);

it('traverses nested elements and arrays with scalar properties', () => {
  const total = useState(3);
  const { root, sandbox } = mount(
    el('main', [useState(1), [2, el('span', total, { title: total })]], {
      id: 'state',
    })
  );
  expect(root.innerHTML).toBe(
    '<main id="state">12<span title="3">3</span></main>'
  );
  sandbox.update(total, 4);
  expect(root.innerHTML).toBe(
    '<main id="state">12<span title="4">4</span></main>'
  );
});

it('projects mapped objects into scalar bindings on cousin branches', () => {
  const count = useState(2);
  const summary = count.map((n) => ({ label: 'count:' + n, double: n * 2 }));
  const metrics = count.map((n) => ({ current: n, squared: n * n }));
  const { root, sandbox } = mount(
    el('main', [
      el(
        'header',
        summary.map((x) => x.label),
        { title: summary.map((x) => x.double) }
      ),
      el('footer', [
        el(
          'span',
          metrics.map((x) => x.squared),
          { title: metrics.map((x) => x.current) }
        ),
      ]),
    ])
  );
  sandbox.update(count, 3);
  expect(root.innerHTML).toBe(
    '<main><header title="6">count:3</header><footer><span title="3">9</span></footer></main>'
  );
});

it('patches nested cousins independently of traversal depth', () => {
  const count = useState(1);
  const { root, sandbox } = mount([
    el(
      'aside',
      count.map((n) => n + 1)
    ),
    el('section', [
      el(
        'p',
        count.map((n) => n + 2)
      ),
    ]),
  ]);
  sandbox.update(count, 4);
  expect(root.innerHTML).toBe('<aside>5</aside><section><p>6</p></section>');
});

it('updates a list of element children without replacing their container', () => {
  const rows = useState([1]);
  const { root, sandbox } = mount(
    el(
      'ul',
      ForEach(rows, (item) =>
        el(
          'li',
          item.map((n) => n * 2)
        )
      )
    )
  );
  const ul = root.firstChild;
  sandbox.update(rows, [3, 4]);
  expect(root.firstChild).toBe(ul);
  expect(root.innerHTML).toBe('<ul><li>6</li><li>8</li></ul>');
});

it.each([true, false])(
  'toggles a single conditional child and child-array siblings (initial=%s)',
  (initial) => {
    const visible = useState(initial);
    const { root, sandbox } = mount([
      el('p', If(visible, 'a')),
      el('div', ['left', If(visible, 'b'), 'right']),
    ]);
    for (const show of [initial, !initial, initial]) {
      sandbox.update(visible, show);
      expect(root.innerHTML).toBe(
        show ? '<p>a</p><div>leftbright</div>' : '<p></p><div>leftright</div>'
      );
    }
  }
);
