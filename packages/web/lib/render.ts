import { render } from '@xania/reactivity';
import { DomAutomaton } from './dom-automaton';

export function renderDOM(view: any, root: HTMLElement) {
  return render(view, new DomAutomaton(root));
}
