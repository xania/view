import { describe, expect, it } from 'vitest';
import { render } from '../lib/render';
import { useState } from '../lib/state';
import { JsonAutomaton } from '../lib/json-automaton';
import { ForEach } from '../lib/core/for';

describe('render list', () => {
  it('foreach with static template', () => {
    // prepare view
    var values = useState([1, 2, 3]);
    const view = ForEach(values, '-');

    // render view
    const root: any[] = ['root'];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual(['root', '-', '-', '-']);
  });

  it('foreach static and sync', () => {
    // prepare view
    var values = useState([1, 2, 3]);
    const view = [1, ForEach(values, '-'), 2];

    // render view
    const root: any[] = ['root'];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual(['root', [1, '-', '-', '-', 2]]);
  });

  it('foreach in property', () => {
    // prepare view
    var values = useState([1, 2, 3]);
    const view = { prop: [1, ForEach(values, '-'), 2] };

    // render view
    const root: any[] = ['root'];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual([
      'root',
      {
        prop: [1, '-', '-', '-', 2],
      },
    ]);
  });

  it('foreach multiple mappings', () => {
    // prepare view
    const values = useState([1]);
    const view = ForEach(values, (v) => ({
      double: v.map((x) => x * 2),
      triple: v.map((x) => x * 3),
    }));

    // render view
    const root: any[] = ['root'];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual([
      'root',
      {
        double: 2,
        triple: 3,
      },
    ]);
  });

  it('foreach item state simple', async () => {
    // prepare view
    var values = useState([1, 2, 3]);
    const view = ForEach(values, (e) => e);

    // render view
    const root: any[] = ['root'];
    await render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual(['root', 1, 2, 3]);
  });

  it('uses the latest external state for the first insertion', async () => {
    const items = useState<number[]>([]);
    const label = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      ForEach(items, label),
      new JsonAutomaton(root)
    );

    await sandbox.update(label, 'new');
    await sandbox.update(items, [1]);

    expect(root).toStrictEqual(['new']);
  });

  it('foreach external state simple', async () => {
    // prepare view
    var values = useState([1, 2, 3]);
    const state = useState(123);
    const view = ForEach(values, state);

    // render view
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual(['root', 123, 123, 123]);

    // additional update
    sandbox.update(state, 456);

    // assert
    expect(root).toStrictEqual(['root', 456, 456, 456]);

    sandbox.update(values, [1, 2, 3, 4]);
    expect(root).toStrictEqual(['root', 456, 456, 456, 456]);
  });

  it('foreach external state with sibling foreach', async () => {
    // prepare view
    var values = useState([1, 2]);
    const state1 = useState(1);
    const state2 = useState(2);
    const view = [ForEach(values, state1), ForEach(values, state2)];

    // render view
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual(['root', [1, 1, 2, 2]]);

    // additional update
    sandbox.update(state1, 456);

    // assert
    expect(root).toStrictEqual(['root', [456, 456, 2, 2]]);

    // additional update
    sandbox.update(state2, 45);

    // assert
    expect(root).toStrictEqual(['root', [456, 456, 45, 45]]);
  });

  it('streams the left list before a pending sibling and patches the right list after the left grows', async () => {
    const left = useState(['a']);
    const right = useState(['b']);
    let resolveSeparator!: (value: string) => void;
    const separator = new Promise<string>((resolve) => {
      resolveSeparator = resolve;
    });
    const root: any[] = [];
    const rendering = render(
      [
        ForEach(left, (item) => item),
        separator,
        ForEach(right, (item) => item),
        'end',
      ],
      new JsonAutomaton(root)
    );

    expect(root).toStrictEqual([['a']]);

    resolveSeparator('|');
    const sandbox = await rendering;
    expect(root).toStrictEqual([['a', '|', 'b', 'end']]);

    await sandbox.update(left, ['a', 'c']);
    await sandbox.update(right, ['updated']);

    expect(root).toStrictEqual([['a', 'c', '|', 'updated', 'end']]);
  });

  it('updates a reactive sibling after a foreach grows', async () => {
    const rows = useState(['a']);
    const footer = useState('old');
    const view = [ForEach(rows, (item) => item), footer];
    const root: any[] = [];
    const sandbox = await render(view, new JsonAutomaton(root));

    await sandbox.update(rows, ['a', 'b']);
    expect(root).toStrictEqual([['a', 'b', 'old']]);

    await sandbox.update(footer, 'new');
    expect(root).toStrictEqual([['a', 'b', 'new']]);
  });

  it('patches a value between lists using only the width of its predecessors', async () => {
    const left = useState(['a']);
    const right = useState(['x']);
    const middle = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      [ForEach(left, (item) => item), middle, ForEach(right, (item) => item)],
      new JsonAutomaton(root)
    );

    await sandbox.update(middle, 'new');
    expect(root).toStrictEqual([['a', 'new', 'x']]);
    await sandbox.update(left, []);
    await sandbox.update(middle, 'first');
    expect(root).toStrictEqual([['first', 'x']]);
  });

  it('patches a footer derived from the list after reconciliation', async () => {
    const rows = useState(['a']);
    const root: any[] = [];
    const sandbox = await render(
      [ForEach(rows, (item) => item), rows.map((items) => items.length)],
      new JsonAutomaton(root)
    );

    await sandbox.update(rows, ['a', 'b']);
    expect(root).toStrictEqual([['a', 'b', 2]]);
    await sandbox.update(rows, []);
    expect(root).toStrictEqual([[0]]);
  });

  it('restores the enclosing offset after patching each item from external state', async () => {
    const rows = useState(['a', 'b']);
    const label = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      ['start', ForEach(rows, () => label), label],
      new JsonAutomaton(root)
    );

    await sandbox.update(label, 'new');
    expect(root).toStrictEqual([['start', 'new', 'new', 'new']]);
    await sandbox.update(rows, []);
    await sandbox.update(label, 'empty');
    expect(root).toStrictEqual([['start', 'empty']]);
  });

  it('traverses object and array siblings after a list grows and shrinks', async () => {
    const rows = useState(['a']);
    const label = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      [ForEach(rows, (item) => item), { label }, [label]],
      new JsonAutomaton(root)
    );
    const [, object, array] = root[0];

    await sandbox.update(rows, ['a', 'b']);
    await sandbox.update(label, 'grown');
    expect(root).toStrictEqual([['a', 'b', { label: 'grown' }, ['grown']]]);
    await sandbox.update(rows, []);
    await sandbox.update(label, 'empty');
    expect(root).toStrictEqual([[{ label: 'empty' }, ['empty']]]);
    expect(root[0][0]).toBe(object);
    expect(root[0][1]).toBe(array);
  });

  it('updates nested foreach output from a mapped outer item state', async () => {
    const todos = useState([{ id: 1, labels: ['complete', '#1'] }]);
    const view = ForEach(todos, (todo) => ({
      id: todo.map((item) => item.id),
      labels: [
        ForEach(
          todo.map((item) => item.labels),
          (label) => label
        ),
      ],
    }));

    const root: any[] = [];
    const sandbox = await render(view, new JsonAutomaton(root));

    await sandbox.update(todos, [{ id: 1, labels: ['open', 'next'] }]);

    expect(root).toStrictEqual([
      {
        id: 1,
        labels: ['open', 'next'],
      },
    ]);
  });

  it('renders the outer item inside a nested list on initial render', () => {
    const inner = useState([1]);
    const view = ForEach(useState(['outer']), (item) => [ForEach(inner, item)]);
    const root: any[] = [];

    render(view, new JsonAutomaton(root));

    expect(root).toStrictEqual([['outer']]);
  });

  it('removes an initially rendered nested item with a static body', async () => {
    const inner = useState([1]);
    const view = ForEach(useState([1]), [ForEach(inner, 'child')]);
    const root: any[] = [];
    const sandbox = await render(view, new JsonAutomaton(root));
    expect(root).toStrictEqual([['child']]);

    await sandbox.update(inner, []);

    expect(root).toStrictEqual([[]]);
  });

  it('nested foreach basic', () => {
    // prepare view
    var values = useState([1, 2]);
    var nested = useState([1]);

    const view = ForEach(values, (e) => [e, ForEach(nested, [e, '-'])]);

    // render view
    const root: any[] = ['root'];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual(['root', [1, [1, '-']], [2, [2, '-']]]);
  });

  // Direct ForEach bodies do not yet retain nested regions per parent item.
  it.skip('nested foreach shared target', async () => {
    // prepare view
    var values = useState([1, 2]);
    var nested = useState([1]);

    const view = ForEach(values, (e) =>
      ForEach(nested, (p) => ({ outer: e, inner: p }))
    );

    // render view
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual([
      'root',
      { outer: 1, inner: 1 },
      { outer: 2, inner: 1 },
    ]);
    await sandbox.update(nested, [2, 3]);
    expect(root).toStrictEqual([
      'root',
      { outer: 1, inner: 2 },
      { outer: 1, inner: 3 },
      { outer: 2, inner: 2 },
      { outer: 2, inner: 3 },
    ]);
    await sandbox.update(values, [2, 3, 1]);
    expect(root).toStrictEqual([
      'root',
      { outer: 2, inner: 2 },
      { outer: 2, inner: 3 },
      { outer: 3, inner: 2 },
      { outer: 3, inner: 3 },
      { outer: 1, inner: 2 },
      { outer: 1, inner: 3 },
    ]);
    await sandbox.update(nested, []);
    expect(root).toStrictEqual(['root']);
    await sandbox.update(values, [3]);
    await sandbox.update(nested, [4]);
    expect(root).toStrictEqual(['root', { outer: 3, inner: 4 }]);
  });

  // Direct ForEach bodies do not yet retain nested regions per parent item.
  it.skip('tracks shared nested list widths across replacements and siblings', async () => {
    const rows = useState([[1], [2, 3]]);
    const footer = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      [ForEach(rows, (row) => ForEach(row, (item) => item)), footer],
      new JsonAutomaton(root)
    );
    expect(root).toStrictEqual([[1, 2, 3, 'old']]);
    await sandbox.update(rows, [[4, 5, 6], [], [7, 8]]);
    await sandbox.update(footer, 'new');
    expect(root).toStrictEqual([[4, 5, 6, 7, 8, 'new']]);
    await sandbox.update(rows, [[9], [10]]);
    expect(root).toStrictEqual([[9, 10, 'new']]);
    await sandbox.update(rows, []);
    expect(root).toStrictEqual([['new']]);
  });

  it('initializes nested sibling lists in each new parent with the current root state', async () => {
    const parents = useState(['A', 'B']);
    const source = useState({ values: [1] });
    const values = source.map((item) => item.values);
    const root: any[] = [];
    const sandbox = await render(
      ForEach(parents, (parent) => [
        parent,
        ForEach(values, (value) => value),
        '|',
        ForEach(values, (value) => value),
      ]),
      new JsonAutomaton(root)
    );
    expect(root).toStrictEqual([
      ['A', 1, '|', 1],
      ['B', 1, '|', 1],
    ]);

    await sandbox.update(source, { values: [2, 3] });
    await sandbox.update(parents, ['B', 'C', 'A']);
    expect(root).toStrictEqual([
      ['B', 2, 3, '|', 2, 3],
      ['C', 2, 3, '|', 2, 3],
      ['A', 2, 3, '|', 2, 3],
    ]);

    await sandbox.update(source, { values: [4] });
    expect(root).toStrictEqual([
      ['B', 4, '|', 4],
      ['C', 4, '|', 4],
      ['A', 4, '|', 4],
    ]);
  });

  it('foreach item state with async values', async () => {
    const values = useState([1, 2, 3]);
    const view = ForEach(values, (item) =>
      item.map((value) => Promise.resolve(value * 2))
    );

    const root: any[] = ['root'];
    await render(view, new JsonAutomaton(root));

    expect(root).toStrictEqual(['root', 2, 4, 6]);
  });

  it('update foreach basic', async () => {
    // prepare view
    var values = useState([1, 2]);

    const view = ForEach(values, '-');

    // render view
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));
    // assert
    expect(root).toStrictEqual(['root', '-', '-']);

    // update
    sandbox.update(values, [1, 2, 3]);

    // assert
    expect(root).toStrictEqual(['root', '-', '-', '-']);
  });

  it('moves existing foreach output without recreating items', async () => {
    const values = useState([1, 2, 3]);
    const view = ForEach(values, (item) => ({ value: item }));
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    expect(root).toStrictEqual([
      'root',
      { value: 1 },
      { value: 2 },
      { value: 3 },
    ]);
    const [first, second, third] = root.slice(1);

    await sandbox.update(values, [3, 1, 2]);

    expect(root).toStrictEqual([
      'root',
      { value: 3 },
      { value: 1 },
      { value: 2 },
    ]);
    expect(root[1]).toBe(third);
    expect(root[2]).toBe(first);
    expect(root[3]).toBe(second);
  });

  it('updates an existing foreach item without recreating its output', async () => {
    const values = useState([1, 2, 3]);
    const view = ForEach(values, (item) => ({
      value: item,
      double: item.map((value) => value * 2),
    }));
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));
    const [first, second, third] = root.slice(1);

    await sandbox.update(values, [1, 4, 3]);

    expect(root).toStrictEqual([
      'root',
      { value: 1, double: 2 },
      { value: 4, double: 8 },
      { value: 3, double: 6 },
    ]);
    expect(root[1]).toBe(first);
    expect(root[2]).toBe(second);
    expect(root[3]).toBe(third);
  });

  it('keeps parent list values available while reconciling foreach items', async () => {
    const values = useState([1]);
    const view = ForEach(
      values,
      values.map((items) => items.length)
    );
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    expect(root).toStrictEqual(['root', 1]);

    await sandbox.update(values, [2, 3]);

    expect(root).toStrictEqual(['root', 2, 2]);

    await sandbox.update(values, [4]);

    expect(root).toStrictEqual(['root', 1]);
  });

  it('updates foreach sibling mappings from the same item state', async () => {
    const values = useState([1]);
    const view = ForEach(values, (v) => ({
      double: v.map((x) => x * 2),
      triple: v.map((x) => x * 3),
    }));

    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    expect(root).toStrictEqual([
      'root',
      {
        double: 2,
        triple: 3,
      },
    ]);

    await sandbox.update(values, [2]);

    expect(root).toStrictEqual([
      'root',
      {
        double: 4,
        triple: 6,
      },
    ]);
  });

  it('updates foreach async sibling mappings from the same item state', async () => {
    const values = useState([1]);
    const view = ForEach(values, (v) => ({
      double: v.map((x) => Promise.resolve(x * 2)),
      triple: v.map((x) => Promise.resolve(x * 3)),
    }));

    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    await sandbox.update(values, [2]);

    expect(root).toStrictEqual([
      'root',
      {
        double: 4,
        triple: 6,
      },
    ]);
  });

  it('finishes async updates and insertions before patching the footer', async () => {
    const rows = useState([1]);
    const root: any[] = [];
    let release!: (value: number) => void;
    const pending = new Promise<number>((resolve) => {
      release = resolve;
    });
    const sandbox = await render(
      [
        ForEach(rows, (row) => ({
          value: row.map((n) => (n === 2 ? pending : Promise.resolve(n))),
        })),
        rows.map((items) => items.length),
      ],
      new JsonAutomaton(root)
    );

    const update = sandbox.update(rows, [2, 3]);
    expect(root).toStrictEqual([[{ value: 1 }, 1]]);
    release(2);
    await update;
    expect(root).toStrictEqual([[{ value: 2 }, { value: 3 }, 2]]);
  });

  it('awaits async external state patches for every item and sibling', async () => {
    const label = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      [
        ForEach(useState([1, 2]), {
          text: label.map((value) => Promise.resolve(value)),
        }),
        label,
      ],
      new JsonAutomaton(root)
    );

    await sandbox.update(label, 'new');
    expect(root).toStrictEqual([[{ text: 'new' }, { text: 'new' }, 'new']]);
  });

  it('rejects the update when an async item patch fails', async () => {
    const rows = useState<number[]>([]);
    const failure = new Error('item failed');
    const sandbox = await render(
      ForEach(rows, (row) => row.map(() => Promise.reject(failure))),
      new JsonAutomaton([])
    );

    await expect(sandbox.update(rows, [1])).rejects.toBe(failure);
  });

  it('preserves item frames across reconcile churn', async () => {
    const values = useState([1, 2]);
    const view = ForEach(values, (v) => ({
      value: v,
      double: v.map((x) => x * 2),
    }));

    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    expect(root).toStrictEqual([
      'root',
      {
        value: 1,
        double: 2,
      },
      {
        value: 2,
        double: 4,
      },
    ]);

    await sandbox.update(values, [2, 3]);

    expect(root).toStrictEqual([
      'root',
      {
        value: 2,
        double: 4,
      },
      {
        value: 3,
        double: 6,
      },
    ]);
  });

  it('updates adjacent foreach siblings from distinct list states independently', async () => {
    // prepare view
    var values1 = useState([1, 2]);
    var values2 = useState([1, 2]);
    const view = [ForEach(values1, '-'), ForEach(values2, '+')];

    // render view
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    sandbox.update(values1, [1, 2, 3]);

    // assert
    expect(root).toStrictEqual(['root', ['-', '-', '-', '+', '+']]);
  });

  it('updates adjacent foreach siblings from the same list state', async () => {
    // prepare view
    var values = useState([1, 2]);
    const view = [ForEach(values, '-'), ForEach(values, '+')];

    // render view
    const root: any[] = ['root'];
    const sandbox = await render(view, new JsonAutomaton(root));

    sandbox.update(values, [1, 2, 3]);

    // assert
    expect(root).toStrictEqual(['root', ['-', '-', '-', '+', '+', '+']]);
  });

  it('renders two nested foreach blocks simple', () => {
    // prepare view
    const visible = useState(true);
    const left = useState([1, 2]);
    const right = useState(['a', 'b']);
    const view = [
      'left',
      ForEach(left, (item) => ({ left: item })),
      'middle',
      ForEach(right, (item) => ({ right: item })),
      'right',
    ];

    // render view
    const root: any[] = ['root'];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual([
      'root',
      [
        'left',
        { left: 1 },
        { left: 2 },
        'middle',
        { right: 'a' },
        { right: 'b' },
        'right',
      ],
    ]);
  });
});
