import {
  AppendResult,
  children,
  events,
  type as objectType,
  type Automaton,
  type Cursor,
  type ObjectEvents,
} from './automaton';
import { OutputCursor } from './cursor';
export { children, events, type, type ObjectEvents } from './automaton';

type JsonObject = Record<PropertyKey, any>;
type Output = JsonObject | any[];

export class JsonAutomaton implements Automaton<any[]> {
  private readonly stack: Output[] = [];
  private output: Output;
  private property?: string;
  constructor(public readonly rootOutput: Output) {
    this.output = rootOutput;
  }
  get width() {
    return Array.isArray(this.output) ? this.output.length : undefined;
  }
  private enter(output: Output) {
    this.stack.push(this.output);
    this.output = output;
  }
  pop() {
    const parent = this.stack.pop();
    if (!parent) throw Error('Cannot pop root');
    this.output = parent;
  }
  appendArray() {
    const array: any[] = [];
    this.appendValue(array);
    this.enter(array);
    return AppendResult.Nested;
  }
  appendObject(tag?: string, handlers?: ObjectEvents) {
    const object: JsonObject = {};
    if (tag) object[objectType] = tag;
    if (handlers && Object.keys(handlers).length)
      object[events] = { ...handlers };
    this.appendValue(object);
    this.enter(object);
  }
  selectProperty(property: string) {
    this.property = property;
  }
  pushChildren() {
    if (Array.isArray(this.output)) throw Error('Expected object');
    this.enter((this.output[children] ??= []));
  }
  appendText(value: string | number) {
    this.appendValue(value);
  }
  appendValue(value: unknown) {
    if (Array.isArray(this.output)) this.output.push(value);
    else {
      if (this.property === undefined) throw Error('Expected a property');
      this.output[this.property] = value;
      this.property = undefined;
    }
  }
  appendFragment(fragment: any[]) {
    if (!Array.isArray(this.output)) throw Error('Expected array');
    this.output.push(...fragment);
    return fragment.length;
  }
  beginTemplate() {
    this.enter([]);
  }
  endTemplate() {
    const result = this.output;
    if (!Array.isArray(result)) throw Error('Expected template');
    this.pop();
    return result;
  }
  clone(fragment: any[]) {
    return fragment.map(cloneTemplateItem);
  }
  createCursor(fragment?: any[]) {
    return new JsonCursor(fragment ?? this.rootOutput);
  }
}

class JsonCursor extends OutputCursor<JsonObject> implements Cursor<any[]> {
  get width() {
    return this.output.length as number;
  }
  pushIndex() {
    this.enter(this.output[this.offset++]);
  }
  pushChildren() {
    this.enter(this.output[children]);
  }
  pushProperty(key: PropertyKey) {
    this.enter(this.output[key]);
  }
  setValue(value: unknown) {
    this.output[this.offset++] = value;
  }
  setProperty(key: PropertyKey, value: unknown) {
    if (typeof this.output.update === 'function')
      this.output.update(key, value);
    else this.output[key] = value;
  }
  insert(fragment: any[]) {
    this.output.splice(this.offset, 0, ...fragment);
    this.advance(fragment.length);
    return fragment.length;
  }
  remove(count: number): any[] {
    return this.output.splice(this.offset, count);
  }
  move(from: number, to: number, count: number) {
    this.output.splice(to, 0, ...this.output.splice(from, count));
  }
}

function cloneTemplateItem<T>(item: T): T {
  if (item instanceof Array) {
    return item.map(cloneTemplateItem) as T;
  }

  if (item && item.constructor === Object) {
    const clone: Record<string | number | symbol, any> = {};
    for (const key of Reflect.ownKeys(item)) {
      clone[key] = cloneTemplateItem(
        (item as Record<string | number | symbol, any>)[key]
      );
    }
    return clone as T;
  }

  return item;
}
