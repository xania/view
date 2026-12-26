import { DomAutomaton, render } from '@xania/reactivity';

export function renderDOM(view: any, root: HTMLElement) {
  return render(view, new DomAutomaton(root));
}
