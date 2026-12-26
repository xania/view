export enum AppendResult {
  Nested,
  Flattened,
}

export interface Automaton<F> {
  /** Undefined for a root object, otherwise the number of existing siblings. */
  readonly width: number | undefined;
  appendArray(): AppendResult;
  appendObject(type?: string, handlers?: ObjectEvents): void;
  appendText(value: string | number): void;
  appendValue(value: unknown): void;
  appendFragment(fragment: F): number;
  pushChildren(): void;
  selectProperty(property: string): void;
  pop(): void;

  beginTemplate(): void;
  endTemplate(): F;
  clone(fragment: F): F;
  createCursor(fragment?: F): Cursor<F>;
}

export interface Cursor<F> {
  readonly offset: number;
  readonly width: number;
  pushChildren(): void;
  pushProperty(property: PropertyKey): void;
  pushIndex(): void;
  pop(): void;
  advance(count: number): void;
  seek(offset: number): void;
  setText(value: string): void;
  setValue(value: unknown): void;
  setProperty(property: PropertyKey, value: unknown): void;
  /** Insert consumes the fragment and advances by the returned width. */
  insert(fragment: F): number;
  remove(count: number): F;
  /** Destination is measured after removal. Leaves the cursor position unchanged. */
  move(from: number, to: number, count: number): void;
}

export const type = Symbol('type');
export const events = Symbol('events');
export const children = Symbol('children');
export type ObjectEvents = Record<string, unknown>;
