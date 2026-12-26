/** The parent position is saved after consuming a child slot. */
export abstract class OutputCursor<T> {
  private readonly parents: { output: T; offset: number }[] = [];
  offset = 0;
  constructor(protected output: T) {}
  protected enter(output: T) {
    this.parents.push({ output: this.output, offset: this.offset });
    this.output = output;
    this.offset = 0;
  }
  pop() {
    const parent = this.parents.pop();
    if (!parent) throw Error('Output stack underflow');
    this.output = parent.output;
    this.offset = parent.offset;
  }
  advance(count: number) {
    this.offset += count;
  }
  seek(offset: number) {
    this.offset = offset;
  }
  setText(value: string) {
    this.setValue(value);
  }
  abstract setValue(value: unknown): void;
}
