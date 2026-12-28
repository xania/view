/**
 * An arrow represents a transformation from an input of type `S` to an output
 * of type `T`.
 *
 * In many cases the input is not known ahead of time, or we intentionally do
 * not want to depend on it directly for separation-of-concerns reasons. The
 * output may be produced as a plain value, a `Promise<T>`, or another deferred
 * form.
 *
 * We should not assume how an arrow evaluates internally. That behavior is
 * determined by the rendering engine. In some cases it may wrap a JavaScript
 * function; in others it may represent deferred work or structural access such
 * as property or index selection.
 */

import type { Instruction } from './program';
import type { Event } from './event';

type Optional<T> = T | undefined | void;
export type Value<T> = Optional<T> | Promise<Optional<T>>;

class ArrowBase<S = unknown, T = unknown> {
  get(_: S): Value<T> {
    throw Error('Not yet implemented');
  }
  map<U>(input: ArrowInput<T, U>): Arrow<S, U> {
    if (input instanceof Composed) {
      return new Composed<S, U>([this, ...input.arrows]);
    } else {
      const other = toArrow(input);
      return new Composed<S, U>([this, other]);
    }
  }
}

// Only the declaration cache can construct a property lens.
const propStateToken = Symbol('PropState');

export abstract class Lense<T = any, Writable extends boolean = boolean> {
  readonly key = Symbol();
  readonly initial?: Value<T>;
  private properties?: Map<PropertyKey, PropState<any, any, Writable>>;

  constructor(readonly writable: Writable) {}

  prop<K extends keyof T>(key: K): PropState<T, K, Writable> {
    const properties = (this.properties ??= new Map());
    // JavaScript canonicalizes numeric property keys to strings.
    const cacheKey = typeof key === 'number' ? String(key) : key;
    let property = properties.get(cacheKey);
    if (!property) {
      property = new PropState(this, key, propStateToken);
      properties.set(cacheKey, property);
    }
    return property;
  }

  *propertyLenses(): Generator<PropState<any, any, Writable>> {
    if (this.properties) yield* this.properties.values();
  }

  *descendants(): Generator<Lense> {
    for (const property of this.propertyLenses()) {
      yield property;
      yield* property.descendants();
    }
  }

  map<U>(func: Func<T, U>['func']): Func<T, U> {
    return new Func(this, func, mapValue(this.initial, func));
  }
}

export function isLense(l: any): l is Lense {
  return l instanceof Lense;
}

export class State<T = any> extends Lense<T, true> {
  constructor(
    public readonly scope: Scope,
    public override readonly initial?: Value<T>
  ) {
    super(true);
  }
}

export class ItemState<T = any> extends Lense<T, false> {
  constructor(
    public readonly scope: Scope,
    public readonly list: Lense<T[]>
  ) {
    super(false);
  }
}

export class PropState<
  T,
  K extends keyof T,
  Writable extends boolean = boolean,
> extends Lense<T[K], Writable> {
  constructor(
    readonly parent: Lense<T, Writable>,
    readonly property: K,
    token: typeof propStateToken
  ) {
    super(parent.writable);
    if (token !== propStateToken)
      throw Error('Use parent.prop(key) to obtain a canonical PropState');
    this.initial = mapValue(parent.initial, (value) => value[property]);
  }

  readonly initial: Value<T[K]>;
}

export class Func<T, U> extends Lense<U, false> {
  constructor(
    public readonly parent: Lense<T>,
    public readonly func: (s: T) => Value<U>,
    public override readonly initial: Value<U>
  ) {
    super(false);
  }
}

export class FuncArrow<S, T> extends ArrowBase<S, T> {
  constructor(public func: (s: S) => Value<T>) {
    super();
  }

  get(input: S) {
    return this.func(input);
  }
}

export function mapValue<T, U>(
  src: Value<T>,
  func: (s: T) => Value<U>
): Value<any> {
  if (src === undefined) return undefined;
  if (src === null) return undefined;

  if (src instanceof Promise) {
    return src.then((resolved) => {
      if (resolved === undefined || resolved === null) return undefined;
      return func(resolved);
    });
  }

  return func(src);
}

class Composed<S, T> implements Arrow<S, T> {
  constructor(public arrows: Arrow<any, any>[]) {}

  get(_: S): Value<T> {
    throw Error('Not yet implemented');
  }

  map<U>(input: ArrowInput<T, U>): Arrow<S, U> {
    if (input instanceof Composed) {
      return new Composed<S, U>([...this.arrows, ...input.arrows]);
    }

    const other = toArrow(input);

    return new Composed<S, U>([...this.arrows, other]);
  }
}

export interface Arrow<S = unknown, T = unknown> {
  map<U>(input: ArrowInput<T, U>): Arrow<S, U>;
}

type ArrowInput<S, T> = Arrow<S, T> | ((s: S, prev?: S) => Value<T>);

function toArrow<S, T>(input: ArrowInput<S, T>): Arrow<S, T> {
  if (input instanceof Function) return new FuncArrow<S, T>(input);

  return input;
}

export class Scope {
  constructor(public level: number) {}

  pushScope() {
    return new Scope(this.level + 1);
  }

  state<T>(): State<T>;
  state<T>(initial: Promise<T>): State<T>;
  state<T>(initial: T): State<T>;
  state<T>(initial?: Value<T>) {
    return new State<T>(this, initial);
  }
}

export const RootScope = new Scope(0); // root scope

export function useState<T>(initial: Promise<T>): State<T>;
export function useState<T>(initial: T): State<T>;
export function useState<T>(initial?: Value<T>) {
  return new State<T>(RootScope, initial);
}

export function resolveRootState(lense: Lense): State | ItemState {
  while (!(lense instanceof State)) {
    if (lense instanceof Func || lense instanceof PropState) {
      lense = lense.parent;
    } else if (lense instanceof ItemState) {
      return lense;
    } else {
      throw new Error('Resolve root state failed: not supported lense');
    }
  }
  return lense;
}
