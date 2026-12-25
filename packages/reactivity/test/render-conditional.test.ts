import { describe, expect, it } from 'vitest';
import { render } from '../lib/render';
import { useState } from '../lib/state';
import { JsonAutomaton } from '../lib/json-automaton';
import { If } from '../lib/core/if';
import { ForEach } from '../lib/core/for';

describe('render if', () => {
  it('keeps a sibling in place as a conditional list changes width while visible and hidden', async () => {
    const visible = useState(true);
    const rows = useState([1]);
    const footer = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      ['start', If(visible, ForEach(rows, (row) => row)), { footer }],
      new JsonAutomaton(root)
    );
    const tail = root[0].at(-1);

    await sandbox.update(rows, [1, 2, 3]);
    await sandbox.update(visible, false);
    expect(root).toStrictEqual([['start', { footer: 'old' }]]);

    await sandbox.update(rows, [4, 5]);
    await sandbox.update(footer, 'hidden');
    expect(root).toStrictEqual([['start', { footer: 'hidden' }]]);

    await sandbox.update(visible, true);
    await sandbox.update(footer, 'shown');
    expect(root).toStrictEqual([['start', 4, 5, { footer: 'shown' }]]);
    expect(root[0].at(-1)).toBe(tail);
  });

  it('resolves adjacent conditionals, lists and their footer at live offsets', async () => {
    const left = useState(['a']);
    const right = useState(['x']);
    const first = useState(false);
    const second = useState(true);
    const footer = useState('old');
    const root: any[] = [];
    const sandbox = await render(
      [
        ForEach(left, (item) => item),
        If(first, 'first'),
        If(second, 'second'),
        ForEach(right, (item) => item),
        { footer },
      ],
      new JsonAutomaton(root)
    );
    const tail = root[0].at(-1);
    await sandbox.update(left, ['a', 'b']);
    await sandbox.update(first, true);
    await sandbox.update(second, false);
    await sandbox.update(right, ['y', 'z']);
    await sandbox.update(footer, 'new');
    expect(root).toStrictEqual([
      ['a', 'b', 'first', 'y', 'z', { footer: 'new' }],
    ]);
    expect(root[0].at(-1)).toBe(tail);
  });

  it('accounts for conditional item widths during list reconciliation', async () => {
    const rows = useState([1, 2, 3]);
    const root: any[] = [];
    const sandbox = await render(
      [
        'before',
        ForEach(rows, (item) =>
          If(
            item.map((n) => n % 2 === 1),
            item
          )
        ),
        'after',
      ],
      new JsonAutomaton(root)
    );
    expect(root).toStrictEqual([['before', 1, 3, 'after']]);
    await sandbox.update(rows, [2, 5, 4, 1, 7]);
    expect(root).toStrictEqual([['before', 5, 1, 7, 'after']]);
    await sandbox.update(rows, []);
    expect(root).toStrictEqual([['before', 'after']]);
  });

  it('streams the ready part of a visible body while its sibling is pending', async () => {
    let resolve!: (value: string) => void;
    const pending = new Promise<string>((done) => {
      resolve = done;
    });
    const root: any[] = [];
    const rendering = render(
      If(useState(true), ['first', pending]),
      new JsonAutomaton(root)
    );
    expect(root).toStrictEqual([['first']]);
    resolve('second');
    await rendering;
    expect(root).toStrictEqual([['first', 'second']]);
  });

  it('true branch sync', () => {
    // prepare view
    const view = If(useState(true), 'conditional view');

    // render view
    const root: any[] = [];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual(['conditional view']);
  });

  it('false branch sync', () => {
    // prepare view
    const view = If(useState(false), 'conditional view');

    // render view
    const root: any[] = [];
    render(view, new JsonAutomaton(root));

    // assert
    expect(root).toStrictEqual([]);
  });

  it('applies hidden conditional updates when the region is shown', async () => {
    const state = useState(1);
    const visible = useState(false);
    const view = If(visible, state);

    const root: any[] = [];
    const sandbox = await render(view, new JsonAutomaton(root));

    expect(root).toStrictEqual([]);

    await sandbox.update(state, 2);
    expect(root).toStrictEqual([]);

    await sandbox.update(visible, true);
    expect(root).toStrictEqual([2]);
  });
});
