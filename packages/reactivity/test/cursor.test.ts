import { describe, expect, it } from 'vitest';
import { ForEach } from '../lib/core/for';
import { If } from '../lib/core/if';
import { JsonAutomaton } from '../lib/json-automaton';
import { InstructionEnum as Op } from '../lib/program';
import { render } from '../lib/render';
import { useState } from '../lib/state';

describe('array patch cursors', () => {
  it('routes nested conditional bindings to the appropriate item initializers', async () => {
    const parents = useState([true, false]);
    const items = useState<string[]>([]);
    const root: any[] = [];
    const sandbox = await render(
      ForEach(parents, (parent) =>
        ForEach(items, (item) => If(parent, { item, parent }))
      ),
      new JsonAutomaton(root)
    );

    await sandbox.update(items, ['a', 'b']);
    const visible = [
      { item: 'a', parent: true },
      { item: 'b', parent: true },
    ];
    expect(root).toEqual(visible);
    await sandbox.update(parents, [true, true]);
    expect(root).toEqual([...visible, ...visible]);
  });

  it('omits unavailable reads, mappings and writes from each template initializer', async () => {
    const groups = useState(['a']);
    const rows = useState(['b']);
    const items = useState<number[]>([]);
    const automaton = new JsonAutomaton([]);
    const sandbox = await render(
      ForEach(groups, (group) =>
        ForEach(rows, (row) =>
          ForEach(items, (item) => ({
            group: group.map((g) => g.toUpperCase()).map((g) => g + '!'),
            row: row.map((r) => r.toUpperCase()),
            item,
          }))
        )
      ),
      automaton
    );

    const insert = sandbox.patches
      .get(items)!
      .program.find((i) => i.type === Op.Reconcile)!;
    const bindings = insert.initializers.map((program) =>
      program.map((i) => (i.type === Op.UpdateObject ? i.property : i.type))
    );
    expect(bindings).toEqual([
      [
        Op.PushIndex,
        Op.Read,
        Op.MapState,
        Op.MapState,
        'group',
        Op.Read,
        Op.MapState,
        'row',
        Op.Read,
        'item',
        Op.PopOutput,
      ],
      [
        Op.PushIndex,
        Op.Read,
        Op.MapState,
        'row',
        Op.Read,
        'item',
        Op.PopOutput,
      ],
      [Op.PushIndex, Op.Read, 'item', Op.PopOutput],
    ]);
    await sandbox.update(items, [1]);
    await sandbox.update(rows, ['b', 'd']);
    expect(automaton.rootOutput).toEqual([
      { group: 'A!', row: 'B', item: 1 },
      { group: 'A!', row: 'D', item: 1 },
    ]);
  });

  it('initializes nested insertions in declaration order using the live parent', async () => {
    const parents = useState(['a', 'b']);
    const items = useState<number[]>([]);
    const calls: string[] = [];
    const root: any[] = [];
    const sandbox = await render(
      ForEach(parents, (parent) =>
        ForEach(items, (item) => ({
          before: parent.map(async (name) => {
            await Promise.resolve();
            calls.push(name.toUpperCase());
            return name;
          }),
          value: item.map((value) => {
            calls.push(String(value));
            return value;
          }),
          after: parent.map((name) => {
            calls.push(name);
            return name;
          }),
        }))
      ),
      new JsonAutomaton(root)
    );

    await sandbox.update(items, [1]);
    // The shared template has only the local item binding.
    expect(calls).toEqual(['1', 'A', '1', 'a', 'B', '1', 'b']);
    expect(root).toEqual([
      { before: 'a', value: 1, after: 'a' },
      { before: 'b', value: 1, after: 'b' },
    ]);
  });

  it('resolves multiple parent scopes while refreshing nested templates', async () => {
    const groups = useState(['a']);
    const rows = useState(['b']);
    const items = useState<number[]>([]);
    const root: any[] = [];
    const sandbox = await render(
      ForEach(groups, (group) =>
        ForEach(rows, (row) =>
          ForEach(items, (item) => ({
            group: group.map((g) => g.toUpperCase()),
            row,
            item,
          }))
        )
      ),
      new JsonAutomaton(root)
    );
    await sandbox.update(items, [1]);
    await sandbox.update(groups, ['a', 'c']);
    expect(root).toEqual([
      { group: 'A', row: 'b', item: 1 },
      { group: 'C', row: 'b', item: 1 },
    ]);
  });

  it('merges static runs independently for interleaved bindings', async () => {
    const a = useState('a');
    const b = useState('b');
    const root: any[] = [];
    const automaton = new JsonAutomaton(root);
    const sandbox = await render([a, '-', b, a, '-', '-', b], automaton);
    const patches = sandbox.patches;
    expect(
      patches.get(a)!.program.filter((i) => i.type === Op.Advance)
    ).toEqual([{ type: Op.Advance, count: 2 }]);
    expect(
      patches.get(b)!.program.filter((i) => i.type === Op.Advance)
    ).toEqual([
      { type: Op.Advance, count: 2 },
      { type: Op.Advance, count: 3 },
    ]);
    await sandbox.update(b, 'B');
    await sandbox.update(a, 'A');
    expect(root).toEqual([['A', '-', 'B', 'A', '-', '-', 'B']]);
  });

  it('skips pre-existing output with one initial advance', async () => {
    const label = useState('old');
    const root = ['first', 'second'];
    const automaton = new JsonAutomaton(root);
    const sandbox = await render(label, automaton);
    expect(sandbox.patches.get(label)!.program[0]).toEqual({
      type: Op.Advance,
      count: 2,
    });
    await sandbox.update(label, 'new');
    expect(root).toEqual(['first', 'second', 'new']);
  });

  it('coalesces static gaps and skips each preceding region once', async () => {
    const left = useState([1]);
    const right = useState([2]);
    const label = useState('old');
    const root: any[] = [];
    const automaton = new JsonAutomaton(root);
    const sandbox = await render(
      ['a', 'b', ForEach(left, '-'), ForEach(right, '+'), label, label, 'end'],
      automaton
    );
    const program = sandbox.patches.get(label)!.program;
    expect(program).toEqual([
      { type: Op.PushIndex },
      { type: Op.Advance, count: 2 },
      { type: Op.AdvanceRegion, regionsKey: expect.any(Symbol) },
      { type: Op.AdvanceRegion, regionsKey: expect.any(Symbol) },
      { type: Op.Read, key: label.key, initial: 'old' },
      { type: Op.UpdateArray },
      { type: Op.Read, key: label.key, initial: 'old' },
      { type: Op.UpdateArray },
      { type: Op.PopOutput },
    ]);
    await sandbox.update(left, []);
    await sandbox.update(right, [1, 2]);
    await sandbox.update(label, 'new');
    expect(root).toEqual([['a', 'b', '+', '+', 'new', 'new', 'end']]);
  });

  it('finishes every shared-array item including the last and skips hidden content', async () => {
    const rows = useState([true, false, true]);
    const label = useState('old');
    const root: any[] = [];
    const automaton = new JsonAutomaton(root);
    const sandbox = await render(
      [ForEach(rows, (row) => If(row, label)), label],
      automaton
    );
    const iterate = sandbox.patches
      .get(label)!
      .program.find((i) => i.type === Op.Iterate);
    expect(iterate?.loopBody.map((i) => i.type)).toEqual([
      Op.PushConditional,
      Op.Read,
      Op.UpdateArray,
      Op.PopOutput,
    ]);
    await sandbox.update(label, 'new');
    expect(root).toEqual([['new', 'new', 'new']]);
    await sandbox.update(rows, [false, false]);
    await sandbox.update(label, 'after');
    expect(root).toEqual([['after']]);
    await sandbox.update(rows, [true, true, true]);
    expect(root).toEqual([['after', 'after', 'after', 'after']]);
  });

  it('skips the unpatched conditional tail and finishes the last item', async () => {
    const rows = useState([1, 2]);
    const tags = useState([1]);
    const label = useState('a');
    const visible = useState(true);
    const root: any[] = [];
    const automaton = new JsonAutomaton(root);
    // Expand siblings directly into the active target. An array literal
    // would create a separate target with its own cursor.
    const body = Symbol('body');
    const content = Symbol('content');
    const sandbox = await render(
      [ForEach(rows, () => body), label],
      automaton,
      {
        expand({ viewStack }, view) {
          if (view === body)
            viewStack.push('end', ForEach(tags, '+'), If(visible, content));
          else if (view === content) viewStack.push('-', label);
          else return false;
          return true;
        },
      }
    );
    const iterate = sandbox.patches
      .get(label)!
      .program.find((i) => i.type === Op.Iterate);
    expect(iterate?.loopBody.map((i) => i.type)).toEqual([
      Op.PushConditional,
      Op.Read,
      Op.UpdateArray,
      Op.PopOutput,
      Op.AdvanceRegion,
      Op.Advance,
    ]);
    await sandbox.update(tags, [1, 2]);
    await sandbox.update(label, 'b');
    expect(root).toEqual([
      ['b', '-', '+', '+', 'end', 'b', '-', '+', '+', 'end', 'b'],
    ]);
    await sandbox.update(visible, false);
    await sandbox.update(label, 'c');
    expect(root).toEqual([['+', '+', 'end', '+', '+', 'end', 'c']]);
    await sandbox.update(visible, true);
    expect(root).toEqual([
      ['c', '-', '+', '+', 'end', 'c', '-', '+', '+', 'end', 'c'],
    ]);
  });

  it('discards trailing advances inside a separate array target', async () => {
    const rows = useState([1, 2]);
    const root: any[] = [];
    const automaton = new JsonAutomaton(root);
    const sandbox = await render(
      ForEach(rows, (item) => [item, 'tail']),
      automaton
    );
    const reconcile = sandbox.patches
      .get(rows)!
      .program.find((i) => i.type === Op.Reconcile);
    expect(reconcile?.loopBody.map((i) => i.type)).toEqual([
      Op.PushIndex,
      Op.Read,
      Op.UpdateArray,
      Op.PopOutput,
    ]);
    await sandbox.update(rows, [3, 4, 5]);
    expect(root).toEqual([
      [3, 'tail'],
      [4, 'tail'],
      [5, 'tail'],
    ]);
  });

  it('consumes a region once when a state drives its structure and body', async () => {
    const rows = useState([1]);
    const size = rows.map((items) => items.length);
    const root: any[] = [];
    const sandbox = await render(
      [
        ForEach(rows, size),
        If(
          rows.map((items) => items.length > 0),
          size
        ),
        size,
      ],
      new JsonAutomaton(root)
    );
    await sandbox.update(rows, [1, 2]);
    expect(root).toEqual([[2, 2, 2, 2]]);
    await sandbox.update(rows, []);
    expect(root).toEqual([[0]]);
    await sandbox.update(rows, [3]);
    expect(root).toEqual([[1, 1, 1]]);
  });
});

describe('JSON output contracts', () => {
  it('constructs static nested arrays without retaining programs', () => {
    const root: any[] = [];
    const sandbox = render([['a'], 'b'], new JsonAutomaton(root));
    expect(sandbox).not.toBeInstanceOf(Promise);
    if (sandbox instanceof Promise)
      throw Error('Expected synchronous rendering');
    expect(sandbox.patches.size).toBe(0);
    expect(root).toEqual([[['a'], 'b']]);
  });

  it('keeps independent cursors and detached fragments isolated', () => {
    const root = [['a', 'b'], 'c'];
    const machine = new JsonAutomaton(root);
    const first = machine.createCursor();
    const second = machine.createCursor();
    first.pushIndex();
    first.advance(1);
    second.advance(1);
    second.setText('C');
    first.setText('B');
    first.pop();
    expect(first.offset).toBe(1);
    const fragment = first.remove(1);
    expect(root).toEqual([['a', 'B']]);
    expect(first.insert(fragment)).toBe(1);
    expect(first.offset).toBe(2);
    expect(root).toEqual([['a', 'B'], 'C']);
  });
});
