import { expect, it } from 'vitest';
import { ForEach, If, useState } from '@xania/reactivity';
import { InstructionEnum as Op } from '@xania/reactivity/program';
import { DomAutomaton } from '../lib';
import { element as el, mount, nodes } from './dom';

it('keeps independent cursors and consumed fragments isolated', () => {
  const root = document.createElement('div');
  root.innerHTML = '<p>a<i></i></p>c';
  const machine = new DomAutomaton(root);
  const first = machine.createCursor(),
    second = machine.createCursor();
  first.pushIndex();
  first.pushChildren();
  first.advance(1);
  second.advance(1);
  second.setText('C');
  const fragment = first.remove(1);
  const child = fragment.firstChild;
  expect(root.innerHTML).toBe('<p>a</p>C');
  expect(first.offset).toBe(1);
  expect(first.insert(fragment)).toBe(1);
  expect(fragment.childNodes.length).toBe(0);
  expect(first.offset).toBe(2);
  expect(root.querySelector('i')).toBe(child);
  first.pop();
  first.pop();
  expect(first.offset).toBe(1);
  expect(second.offset).toBe(2);
});

it('routes nested conditional bindings to the right parent frame', () => {
  const parents = useState([true, false]),
    items = useState<string[]>([]);
  const { root, sandbox } = mount(
    ForEach(parents, (parent) =>
      ForEach(items, (item) =>
        If(parent, el('i', item, { 'data-parent': parent }))
      )
    )
  );
  sandbox.update(items, ['a', 'b']);
  const visible = [
    '<i data-parent="true">a</i>',
    '<i data-parent="true">b</i>',
  ];
  expect(nodes(root)).toEqual(visible);
  sandbox.update(parents, [true, true]);
  expect(nodes(root)).toEqual([...visible, ...visible]);
});

it('omits unavailable bindings at each nested template level', () => {
  const groups = useState(['a']),
    rows = useState(['b']),
    items = useState<number[]>([]);
  const { root, sandbox } = mount(
    ForEach(groups, (group) =>
      ForEach(rows, (row) =>
        ForEach(items, (item) =>
          el('span', undefined, {
            group: group.map((g) => g.toUpperCase()).map((g) => g + '!'),
            row: row.map((r) => r.toUpperCase()),
            item,
          })
        )
      )
    )
  );
  const insert = sandbox.patches
    .get(items)!
    .program.find((i) => i.type === Op.Reconcile)!;
  const bindings = insert.initializers.map((program) =>
    program.map((i) => (i.type === Op.UpdateObject ? i.property : i.type))
  );
  const local = [Op.Read, 'item', Op.PopOutput];
  const row = [Op.Read, Op.MapState, 'row', ...local];
  expect(bindings).toEqual([
    [Op.PushIndex, Op.Read, Op.MapState, Op.MapState, 'group', ...row],
    [Op.PushIndex, ...row],
    [Op.PushIndex, ...local],
  ]);
  sandbox.update(items, [1]);
  sandbox.update(rows, ['b', 'd']);
  expect(
    Array.from(root.querySelectorAll('span'), (span) =>
      ['group', 'row', 'item'].map((key) => span.getAttribute(key))
    )
  ).toEqual([
    ['A!', 'B', '1'],
    ['A!', 'D', '1'],
  ]);
});

it('initializes nested insertions in declaration order using the live parent', async () => {
  const parents = useState(['a', 'b']),
    items = useState<number[]>([]);
  const calls: string[] = [];
  const { root, sandbox } = mount(
    ForEach(parents, (parent) =>
      ForEach(items, (item) =>
        el('i', undefined, {
          before: parent.map(async (name) => {
            await Promise.resolve();
            calls.push(name.toUpperCase());
            return name;
          }),
          value: item.map((n) => {
            calls.push(String(n));
            return n;
          }),
          after: parent.map((name) => {
            calls.push(name);
            return name;
          }),
        })
      )
    )
  );
  await sandbox.update(items, [1]);
  expect(calls).toEqual(['1', 'A', '1', 'a', 'B', '1', 'b']);
  expect(nodes(root)).toEqual([
    '<i before="a" value="1" after="a"></i>',
    '<i before="b" value="1" after="b"></i>',
  ]);
});

it('resolves multiple parent scopes while refreshing shared templates', () => {
  const groups = useState(['a']),
    rows = useState(['b']),
    items = useState<number[]>([]);
  const { root, sandbox } = mount(
    ForEach(groups, (group) =>
      ForEach(rows, (row) =>
        ForEach(items, (item) => [group.map((g) => g.toUpperCase()), row, item])
      )
    )
  );
  sandbox.update(items, [1]);
  sandbox.update(groups, ['a', 'c']);
  expect(nodes(root)).toEqual(['A', 'b', '1', 'C', 'b', '1']);
});

it('merges static runs independently for interleaved bindings', () => {
  const a = useState('a'),
    b = useState('b');
  const { root, sandbox } = mount([a, '-', b, a, '-', '-', b]);
  const advances = (state: typeof a) =>
    sandbox.patches
      .get(state)!
      .program.filter((i) => i.type === Op.Advance)
      .map((i) => i.count);
  expect(advances(a)).toEqual([2]);
  expect(advances(b)).toEqual([2, 3]);
  sandbox.update(b, 'B');
  sandbox.update(a, 'A');
  expect(nodes(root)).toEqual(['A', '-', 'B', 'A', '-', '-', 'B']);
});

it('skips existing text and elements with one initial advance', () => {
  const label = useState('old');
  const root = document.createElement('div');
  root.append('first', document.createElement('hr'));
  const { sandbox } = mount(label, root);
  expect(sandbox.patches.get(label)!.program[0]).toEqual({
    type: Op.Advance,
    count: 2,
  });
  sandbox.update(label, 'new');
  expect(nodes(root)).toEqual(['first', '<hr>', 'new']);
});

it('coalesces static gaps and skips preceding regions once without entering flattened arrays', () => {
  const left = useState([1]),
    right = useState([2]),
    label = useState('old');
  const { root, sandbox } = mount([
    'a',
    ['b', ForEach(left, '-')],
    ForEach(right, '+'),
    label,
    label,
    'end',
  ]);
  const program = sandbox.patches.get(label)!.program;
  expect(program[0]).toEqual({ type: Op.Advance, count: 2 });
  expect(program.map((i) => i.type)).toEqual([
    Op.Advance,
    Op.AdvanceRegion,
    Op.AdvanceRegion,
    Op.Read,
    Op.UpdateArray,
    Op.Read,
    Op.UpdateArray,
  ]);
  sandbox.update(left, []);
  sandbox.update(right, [1, 2]);
  sandbox.update(label, 'new');
  expect(nodes(root)).toEqual(['a', 'b', '+', '+', 'new', 'new', 'end']);
});

it('finishes the last item and skips hidden slots', () => {
  const rows = useState([true, false, true]),
    label = useState('old');
  const { root, sandbox } = mount([
    ForEach(rows, (row) => If(row, label)),
    label,
  ]);
  const iterate = sandbox.patches
    .get(label)!
    .program.find((i) => i.type === Op.Iterate)!;
  expect(iterate.loopBody.map((i) => i.type)).toEqual([
    Op.PushConditional,
    Op.Read,
    Op.UpdateArray,
    Op.PopOutput,
  ]);
  sandbox.update(label, 'new');
  expect(nodes(root)).toEqual(['new', 'new', 'new']);
  sandbox.update(rows, [false, false]);
  sandbox.update(label, 'after');
  expect(nodes(root)).toEqual(['after']);
  sandbox.update(rows, [true, true, true]);
  expect(nodes(root)).toEqual(['after', 'after', 'after', 'after']);
});

it('skips the unpatched conditional tail and the following variable-width region', () => {
  const tags = useState([1]),
    label = useState('a'),
    visible = useState(true);
  const { root, sandbox } = mount([
    ForEach(useState([1, 2]), [
      If(visible, [label, '-']),
      ForEach(tags, '+'),
      'end',
    ]),
    label,
  ]);
  const iterate = sandbox.patches
    .get(label)!
    .program.find((i) => i.type === Op.Iterate)!;
  expect(iterate.loopBody.map((i) => i.type)).toEqual([
    Op.PushConditional,
    Op.Read,
    Op.UpdateArray,
    Op.PopOutput,
    Op.AdvanceRegion,
    Op.Advance,
  ]);
  sandbox.update(tags, [1, 2]);
  sandbox.update(label, 'b');
  expect(nodes(root)).toEqual([
    'b',
    '-',
    '+',
    '+',
    'end',
    'b',
    '-',
    '+',
    '+',
    'end',
    'b',
  ]);
  sandbox.update(visible, false);
  sandbox.update(label, 'c');
  expect(nodes(root)).toEqual(['+', '+', 'end', '+', '+', 'end', 'c']);
  sandbox.update(visible, true);
  expect(nodes(root)).toEqual([
    'c',
    '-',
    '+',
    '+',
    'end',
    'c',
    '-',
    '+',
    '+',
    'end',
    'c',
  ]);
});

it.each([true, false])(
  'retains trailing advances only in flattened templates (flattened=%s)',
  (flattened) => {
    const rows = useState([1, 2]);
    const { root, sandbox } = mount(
      ForEach(rows, (item) =>
        flattened ? [item, 'tail'] : el('p', [item, 'tail'])
      )
    );
    const loop = sandbox.patches
      .get(rows)!
      .program.find((i) => i.type === Op.Reconcile)!.loopBody;
    expect(loop.map((i) => i.type)).toEqual(
      flattened
        ? [Op.Read, Op.UpdateArray, Op.Advance]
        : [
            Op.PushIndex,
            Op.PushChildren,
            Op.Read,
            Op.UpdateArray,
            Op.PopOutput,
            Op.PopOutput,
          ]
    );
    sandbox.update(rows, [3, 4, 5]);
    expect(nodes(root)).toEqual(
      flattened
        ? ['3', 'tail', '4', 'tail', '5', 'tail']
        : ['<p>3tail</p>', '<p>4tail</p>', '<p>5tail</p>']
    );
  }
);

it('consumes each region once when a state drives structure and body', () => {
  const rows = useState([1]),
    size = rows.map((items) => items.length);
  const { root, sandbox } = mount([
    ForEach(rows, size),
    If(
      rows.map((items) => items.length > 0),
      size
    ),
    size,
  ]);
  sandbox.update(rows, [1, 2]);
  expect(nodes(root)).toEqual(['2', '2', '2', '2']);
  sandbox.update(rows, []);
  expect(nodes(root)).toEqual(['0']);
  sandbox.update(rows, [3]);
  expect(nodes(root)).toEqual(['1', '1', '1']);
});
