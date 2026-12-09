import { Automaton, popScope as popTarget } from './automaton';
import { Conditional } from './core/if';
import { ForEachComponent } from './core/for';
import { Sandbox } from './sandbox';
import {
  isLense,
  ItemState,
  resolveRootState,
  State,
} from './state';
import {
  events as objectEvents,
  type as objectType,
  children as objectChildren,
} from './json-automaton';

export interface RenderOption {
  expand(renderState: RenderState, view: any): boolean;
}

export function render(
  view: any,
  automaton: Automaton,
  options?: RenderOption
): Promise<Sandbox> | Sandbox {
  const sandbox = new Sandbox(automaton);

  if (view === undefined || view === null) {
    return sandbox;
  }

  const renderState: RenderState = {
    viewStack: [view],
    promises: [],
  };
  const retval = traverse(sandbox, renderState, options);

  if (retval instanceof Promise) {
    renderState.promises.push(retval);
  }

  if (renderState.promises.length) {
    return Promise.all(renderState.promises).then(() => sandbox);
  } else {
    return sandbox;
  }
}

export interface RenderState {
  viewStack: any[];
  promises: Promise<any>[];
}

export function traverse(
  sandbox: Sandbox,
  renderState: RenderState,
  options?: RenderOption
): void | Promise<void> {
  const { automaton } = sandbox;

  while (renderState.viewStack.length) {
    const curr = renderState.viewStack.pop()!;

    if (curr === null || curr === undefined) {
      continue;
    }

    if (curr instanceof Promise) {
      return curr.then((resolved) => {
        renderState.viewStack.push(resolved);
        return traverse(sandbox, renderState, options);
      });
    }

    if (options?.expand(renderState, curr)) {
      continue;
    }

    if (curr.constructor === String) {
      automaton.appendText(curr);
    } else if (curr.constructor === Number) {
      automaton.appendText(curr);
    } else if (curr.constructor === Conditional) {
      const { expr, visible } = curr;
      sandbox.pushConditional(expr, visible);
      renderState.viewStack.push(popTarget);
      renderState.viewStack.push(curr.body);
    } else if (curr.constructor === ForEachComponent) {
      const { body, initial, expr: list } = curr;

      const iterScope = automaton.currentTarget.scope;
      if (initial && !iterScope.enclosingItem) {
        renderState.viewStack.push(
          new InitializeState(resolveRootState(list), initial)
        );
      }

      renderState.viewStack.push(popTarget);

      const iterState = new ItemState<any>(iterScope, list);
      sandbox.pushIterator(list, iterState);

      if (body instanceof Function) {
        renderState.viewStack.push(body(iterState));
      } else {
        renderState.viewStack.push(body);
      }
    } else if (curr instanceof Function) {
      const result = curr();
      if (result instanceof Promise) {
        return result.then(() => traverse(sandbox, renderState, options));
      }
    } else if (curr instanceof SelectProperty) {
      sandbox.selectProperty(curr.prop);
      renderState.viewStack.push(curr.value);
    } else if (isLense(curr)) {
      const { initial } = curr;

      if (initial instanceof Promise) {
        return initial.then((resolved) => {
          sandbox.appendValue(curr, resolved);
          return traverse(sandbox, renderState, options);
        });
      }

      sandbox.appendValue(curr, initial);
    } else if (curr instanceof InitializeState) {
      const result = sandbox.update(
        curr.expr,
        curr.initial ?? curr.expr.initial,
        true
      );
      if (result instanceof Promise) {
        return result.then(() => traverse(sandbox, renderState, options));
      }
    } else if (curr === popTarget) {
      sandbox.popTarget();
    } else if (curr.constructor === Array) {
      sandbox.pushArray();
      renderState.viewStack.push(popTarget);

      for (let i = curr.length - 1; i >= 0; i--) {
        const item = curr[i];
        if (item !== null && item !== undefined) {
          renderState.viewStack.push(item);
        }
      }
    } else if (curr.constructor === Object) {
      const type = curr[objectType];
      const eventsObject = curr[objectEvents];

      sandbox.appendObject(type, eventsObject);

      renderState.viewStack.push(popTarget);

      const properties = Object.keys(curr);

      for (let idx = properties.length - 1; idx >= 0; idx--) {
        const prop = properties[idx];
        const propValue = curr[prop];

        if (propValue !== undefined) {
          renderState.viewStack.push(new SelectProperty(prop, propValue));
        }
      }

      const children = curr[objectChildren];
      if (children) {
        sandbox.pushChildren();
        renderState.viewStack.push(popTarget);

        if (children instanceof Array) {
          for (let i = children.length - 1; i >= 0; i--) {
            const item = children[i];
            if (item !== null && item !== undefined) {
              renderState.viewStack.push(item);
            }
          }
        } else if (children) {
          renderState.viewStack.push(children);
        }
      }
    } else {
      throw Error('unsupported view');
    }
  }
}
class InitializeState {
  constructor(
    public expr: State<any>,
    public initial?: any
  ) {}
}

class SelectProperty {
  constructor(
    public prop: string,
    public value: any
  ) {}
}
