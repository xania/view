import type { Advancements, Patch } from './advancements';
import { Instruction, Program } from './program';
import { ArrayFragment } from './sandbox';
import { ItemState, Lense, Scope, State } from './state';

export enum AutomatonTargetEnum {
  Array = 'array',
  Object = 'object',
  Iterator = 'iterator',
}

export type AutomatonTarget =
  | AutomatonArrayTarget
  | AutomatonObjectTarget
  | AutomatonIteratorTarget;

type TargetPatches = {
  patches?: Map<State, Patch>;
  // Child programs are wrapped in traversal instructions before reaching their iterator.
  initializerParts?: Map<Patch, Patch>;
};

export type AutomatonIteratorTarget = TargetPatches & {
  list: Lense;
  listState: State;
  initializers: Patch[];
  item: ItemState;
  traversal: Instruction[];
  advancements: Advancements;
  template: any[];
  regionsKey: symbol;
  events?: Map<Event, Instruction[]>;
  scope: Scope;
  type: AutomatonTargetEnum.Iterator;

  values: Record<symbol, any>;
};

export type AutomatonArrayTarget = TargetPatches & {
  output: any[];
  traversal: Program;
  events?: Map<Event, Instruction[]>;
  scope: Scope;
  type: AutomatonTargetEnum.Array;
  advancements: Advancements;

  values: Record<symbol, any>;
};

export type AutomatonObjectTarget = TargetPatches & {
  output: AutomatonObject;
  prop?: string | number | symbol;
  traversal: Program;
  events?: Map<Event, Instruction[]>;
  scope: Scope;
  type: AutomatonTargetEnum.Object;
  values: Record<symbol, any>;
};

type RegionFrame = Record<symbol, any> & { key: string };

export type ITemplate = {
  push(scope: Scope, item: any): void;
  clone(output: any[], visible?: boolean): void;
};

export type AutomatonOutput = {
  update?: (idx: number | string, value: any) => void;
  [key: string | number | symbol]: any;
};

export class AutomatonTemplate implements ITemplate {
  public items: any[] = [];
  public readonly regions: RegionFrame[] = [];
  public patches?: Map<State, Instruction[]>;
  public init?: Instruction[];
  public itemKey?: symbol;

  constructor(
    public readonly scope: Scope,
    public readonly offset: number
  ) {}

  push(item: any) {
    const { items } = this;
    const idx = items.length;
    items.push(item);

    return idx;
  }

  update(idx: number, item: any) {
    this.items[idx] = item;
  }

  createRegion(value: any): RegionFrame {
    const region: RegionFrame = {
      key: value,
    };

    if (this.itemKey) {
      region[this.itemKey] = value;
    }

    return region;
  }

  clone(output: any[], key: any) {
    const offset = output.length;
    const region = this.createRegion(key);
    this.regions.push(region);

    clone(this.items, output);

    return region;
  }

  insert(output: any[] | ArrayFragment, value: any, index: number): void {
    const { offset } = this;
    const region = this.createRegion(value);
    this.regions.splice(index, 0, region);

    if (output instanceof Array) {
      output.splice(index + offset, 0, ...this.items.map(cloneTemplateItem));
    } else if (output instanceof ArrayFragment) {
      output.output.splice(
        index + output.offset + offset,
        0,
        ...this.items.map(cloneTemplateItem)
      );
    }
  }
}

export type AutomatonObject = Record<string | number | symbol, any>;

export function cloneTemplateItem<T>(item: T): T {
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

export function clone(template: any[], output: any[]): void {
  for (const item of template) {
    output.push(cloneTemplateItem(item));
  }
}
