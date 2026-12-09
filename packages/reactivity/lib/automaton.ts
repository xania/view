import { ArrayPosition, Program } from './program';
import { Lense } from './state';
import { AutomatonObjectTarget, AutomatonTarget } from './target';

export interface Automaton {
  currentTarget: AutomatonTarget;
  appendArray(position?: ArrayPosition): AutomatonTarget;
  appendObject(
    type?: string,
    eventsObject?: Record<string, Function>,
    position?: ArrayPosition
  ): AutomatonObjectTarget;
  appendText(content: ITextNode['nodeValue']): void;
  appendValue<T>(stateValue?: T, position?: ArrayPosition): Program | void;
  pushChildren(): AutomatonTarget;
  selectProperty(prop: string): void;
}

export class AutomatonConditional {
  public readonly offset: number;
  private readonly items: any[] = [];

  constructor(
    public output: any[],
    public visible: boolean | void
  ) {
    if (this.output instanceof Array) {
      this.offset = this.output.length;
    } else {
      throw Error(
        'invalid state: expected array scope but got object {' +
          this.output +
          '}'
      );
    }
  }

  push(item: any) {
    const { items } = this;
    const idx = items.length;
    items.push(item);
    if (this.visible) {
      this.output.push(item);
    }
    return idx;
  }
}

export interface ITextNode {
  nodeValue: any;
}

export const popScope = Symbol();
export type IRegion = {
  offset: number;
  push(item: any): void;
  show(visible: boolean): void;
  update(idx: number, value: any): void;
};
