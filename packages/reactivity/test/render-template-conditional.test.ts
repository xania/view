import { expect, it } from 'vitest';
import { children, ForEach, If, JsonAutomaton, render, useState } from '../lib';

it('renders item state inside a conditional in a list template', async () => {
  const root: any[] = [];
  const view = ForEach(useState(['a']), (item) => ({
    [children]: If(useState(true), item),
  }));

  await render(view, new JsonAutomaton(root));

  expect(root).toStrictEqual([{ [children]: ['a'] }]);
});

it('toggles sibling conditionals independently in each foreach item', async () => {
  const first = useState(false);
  const second = useState(true);
  const root: any[] = [];
  const view = ForEach(useState(['a', 'b']), (item) => [
    If(first, item.map((value) => `first:${value}`)),
    If(second, item.map((value) => `second:${value}`)),
    'end',
  ]);

  const sandbox = await render(view, new JsonAutomaton(root));
  expect(root).toStrictEqual([
    ['second:a', 'end'],
    ['second:b', 'end'],
  ]);

  await sandbox.update(first, true);
  expect(root).toStrictEqual([
    ['first:a', 'second:a', 'end'],
    ['first:b', 'second:b', 'end'],
  ]);

  await sandbox.update(second, false);
  expect(root).toStrictEqual([
    ['first:a', 'end'],
    ['first:b', 'end'],
  ]);

  await sandbox.update(first, false);
  expect(root).toStrictEqual([['end'], ['end']]);

  await sandbox.update(second, true);
  expect(root).toStrictEqual([
    ['second:a', 'end'],
    ['second:b', 'end'],
  ]);
});
