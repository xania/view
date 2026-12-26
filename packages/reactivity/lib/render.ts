import { Automaton } from './automaton';
import { Compiler } from './compiler';
import { Conditional } from './core/if';
import { ForEachComponent } from './core/for';
import { Sandbox } from './sandbox';
import { isLense, ItemState } from './state';
import {
  events as objectEvents,
  type as objectType,
  children as objectChildren,
} from './automaton';

const popTarget = Symbol();

export interface RenderOption {
  expand(renderState: RenderState, view: any): boolean;
}

export function render<F>(
  view: any,
  automaton: Automaton<F>,
  options?: RenderOption
): Promise<Sandbox<F>> | Sandbox<F> {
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

export function traverse<F>(
  sandbox: Sandbox<F>,
  renderState: RenderState,
  options?: RenderOption
): void | Promise<void> {
  return walk(new Compiler(sandbox), renderState, options);
}
function walk<F>(
  compiler: Compiler<F>,
  renderState: RenderState,
  options?: RenderOption
): void | Promise<void> {
  while (renderState.viewStack.length) {
    const curr = renderState.viewStack.pop()!;

    if (curr === null || curr === undefined) {
      continue;
    }

    if (curr instanceof Promise) {
      return curr.then((resolved) => {
        renderState.viewStack.push(resolved);
        return walk(compiler, renderState, options);
      });
    }

    if (options?.expand(renderState, curr)) {
      continue;
    }

    if (
      typeof curr === 'string' ||
      typeof curr === 'number' ||
      typeof curr === 'boolean'
    ) {
      compiler.appendLiteral(curr);
    } else if (curr.constructor === Conditional) {
      const { expr, visible } = curr;
      renderState.viewStack.push(compiler.pushConditional(expr, visible));
      renderState.viewStack.push(curr.body);
    } else if (curr.constructor === ForEachComponent) {
      const { body, initial, expr: list } = curr;

      const iterScope = compiler.scope.pushScope();

      renderState.viewStack.push(() => compiler.popIterator(initial));

      const iterState = new ItemState<any>(iterScope, list);
      compiler.pushIterator(list, iterState);

      if (body instanceof Function) {
        renderState.viewStack.push(body(iterState));
      } else {
        renderState.viewStack.push(body);
      }
    } else if (curr instanceof Function) {
      const result = curr();
      if (result instanceof Promise) {
        return result.then(() => walk(compiler, renderState, options));
      }
    } else if (curr instanceof SelectProperty) {
      compiler.selectProperty(curr.prop);
      renderState.viewStack.push(curr.value);
    } else if (isLense(curr)) {
      const { initial } = curr;

      if (initial instanceof Promise) {
        return initial.then((resolved) => {
          compiler.appendValue(curr, resolved);
          return walk(compiler, renderState, options);
        });
      }

      compiler.appendValue(curr, initial);
    } else if (curr === popTarget) {
      compiler.popTarget();
    } else if (curr.constructor === Array) {
      if (compiler.pushArray()) renderState.viewStack.push(popTarget);

      for (let i = curr.length - 1; i >= 0; i--) {
        const item = curr[i];
        if (item !== null && item !== undefined) {
          renderState.viewStack.push(item);
        }
      }
    } else if (curr.constructor === Object) {
      const type = curr[objectType];
      const eventsObject = curr[objectEvents];

      compiler.appendObject(type, eventsObject);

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
      if (children != null) {
        compiler.pushChildren();
        renderState.viewStack.push(popTarget);

        if (children instanceof Array) {
          for (let i = children.length - 1; i >= 0; i--) {
            const item = children[i];
            if (item !== null && item !== undefined) {
              renderState.viewStack.push(item);
            }
          }
        } else {
          renderState.viewStack.push(children);
        }
      }
    } else {
      throw Error('unsupported view');
    }
  }
}
class SelectProperty {
  constructor(
    public prop: string,
    public value: any
  ) {}
}
