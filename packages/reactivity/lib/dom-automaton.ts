import { AppendResult, type Automaton, type Cursor } from './automaton';
import { OutputCursor } from './cursor';

type Container = HTMLElement | DocumentFragment;

function setProperty(node: Container, key: PropertyKey, value: unknown) {
  if (!('setAttribute' in node) || typeof key !== 'string')
    throw Error('Expected an element attribute');
  if (value == null) node.removeAttribute(key);
  else node.setAttribute(key, String(value));
}

export class DomAutomaton implements Automaton<DocumentFragment> {
  private output: Container;
  private readonly stack: Container[] = [];
  private property?: string;
  constructor(readonly rootOutput: Container) {
    this.output = rootOutput;
  }
  get width() {
    return this.output.childNodes.length;
  }
  private enter(output: Container) {
    this.stack.push(this.output);
    this.output = output;
  }
  pop() {
    const parent = this.stack.pop();
    if (!parent) throw Error('Cannot pop root');
    this.output = parent;
  }
  appendArray() {
    if (this.property !== undefined) throw Error('Expected a scalar attribute');
    return AppendResult.Flattened;
  }
  appendObject(tag?: string) {
    if (!tag || this.property !== undefined)
      throw Error('Expected a tagged element in a child sequence');
    const element = this.output.ownerDocument.createElement(tag);
    this.output.appendChild(element);
    this.enter(element);
  }
  selectProperty(name: string) {
    this.property = name;
  }
  pushChildren() {
    this.enter(this.output);
  }
  appendText(value: string | number) {
    this.appendValue(value);
  }
  appendValue(value: unknown) {
    if (this.property !== undefined) {
      setProperty(this.output, this.property, value);
      this.property = undefined;
    } else {
      this.output.appendChild(
        this.output.ownerDocument.createTextNode(String(value ?? ''))
      );
    }
  }
  appendFragment(fragment: DocumentFragment) {
    const width = fragment.childNodes.length;
    this.output.appendChild(fragment);
    return width;
  }
  beginTemplate() {
    this.enter(this.output.ownerDocument.createDocumentFragment());
  }
  endTemplate() {
    const fragment = this.output;
    if (fragment.nodeType !== 11) throw Error('Expected a document fragment');
    this.pop();
    return fragment as DocumentFragment;
  }
  clone(fragment: DocumentFragment) {
    return fragment.cloneNode(true) as DocumentFragment;
  }
  createCursor(fragment?: DocumentFragment) {
    return new DomCursor(fragment ?? this.rootOutput);
  }
}

class DomCursor
  extends OutputCursor<Container>
  implements Cursor<DocumentFragment>
{
  get width() {
    return this.output.childNodes.length;
  }
  pushIndex() {
    const child = this.output.childNodes[this.offset++];
    if (child?.nodeType !== 1) throw Error('Expected a child element');
    this.enter(child as HTMLElement);
  }
  pushChildren() {
    this.enter(this.output);
  }
  pushProperty(): never {
    throw Error('DOM attributes are scalar');
  }
  setProperty(key: PropertyKey, value: unknown) {
    setProperty(this.output, key, value);
  }
  setValue(value: unknown) {
    const node = this.output.childNodes[this.offset++];
    if (node?.nodeType !== 3) throw Error('Expected a text node');
    node.nodeValue = String(value ?? '');
  }
  insert(fragment: DocumentFragment) {
    const width = fragment.childNodes.length;
    this.output.insertBefore(
      fragment,
      this.output.childNodes.item(this.offset)
    );
    this.advance(width);
    return width;
  }
  private detach(offset: number, count: number) {
    const fragment = this.output.ownerDocument.createDocumentFragment();
    for (let i = 0; i < count; i++)
      fragment.appendChild(this.output.childNodes[offset]);
    return fragment;
  }
  remove(count: number) {
    return this.detach(this.offset, count);
  }
  move(from: number, to: number, count: number) {
    const fragment = this.detach(from, count);
    this.output.insertBefore(fragment, this.output.childNodes.item(to));
  }
}
