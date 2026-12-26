import { children, render, type } from '@xania/reactivity';
import { DomAutomaton } from '../lib';

export function element(
  tag: string,
  body?: unknown,
  attrs: Record<string, unknown> = {}
) {
  return { [type]: tag, [children]: body, ...attrs };
}

// Keep adjacent text nodes separate so a merged or missing slot fails the test.
export function nodes(parent: Node) {
  return Array.from(parent.childNodes, (node) =>
    node instanceof Element ? node.outerHTML : node.nodeValue
  );
}

export function mount(view: unknown, root = document.createElement('div')) {
  const sandbox = render(view, new DomAutomaton(root));
  if (sandbox instanceof Promise)
    throw new Error('Expected synchronous construction');
  return { root, sandbox };
}

export async function mountAsync(view: unknown) {
  const root = document.createElement('div');
  const sandbox = await render(view, new DomAutomaton(root));
  return { root, sandbox };
}
