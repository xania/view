export type Program<F = unknown> = Instruction<F>[];

export type Instruction<F = unknown> =
  | FuncInstruction
  | ReadInstruction
  | { type: InstructionEnum.ReadProperty; property: PropertyKey }
  | EffectInstruction
  | JumpInstruction
  | UpdateArrayInstruction
  | UpdateObjectInstruction
  | PopOutputInstruction
  | PushPropertyInstruction
  | PushChildrenInstruction
  | PushIndexInstruction
  | ReconcileInstruction<F>
  | IterateInstruction<F>
  | ConditionalInstruction
  | Advancement
  | PushOutputInstruction<F>;

export type Advancement =
  | { readonly type: InstructionEnum.Advance; readonly count: number }
  | {
      readonly type: InstructionEnum.AdvanceRegion;
      readonly regionsKey: symbol;
    };

export interface ItemPlan<F> {
  template: F;
  values: Record<symbol, any>;
  itemKey: symbol;

  regionsKey: symbol;

  /** Indexed by the template's scope level. Level zero is live output. */
  initializers: Program<F>[];
}
export interface ReconcileInstruction<F = unknown> extends ItemPlan<F> {
  type: InstructionEnum.Reconcile;
  refresh?: Program<F>;
  source: symbol;
  key: symbol;
  loopBody: Instruction<F>[];
}

export interface IterateInstruction<F = unknown> {
  type: InstructionEnum.Iterate;
  regionsKey: symbol;
  loopBody: Instruction<F>[];
  key: symbol;
}
export interface ReadInstruction {
  type: InstructionEnum.Read;
  key: symbol;
  initial: any;
}

export interface FuncInstruction {
  type: InstructionEnum.MapState;
  func: Function;
  sourceKey: symbol;
  targetKey: symbol;
}

export interface EffectInstruction {
  type: InstructionEnum.Effect;
  func: (x: any) => void | Promise<void>;
}

export interface JumpInstruction {
  type: InstructionEnum.Jump;
  steps: number;
}

export interface UpdateArrayInstruction {
  type: InstructionEnum.UpdateArray;
}

export interface UpdateObjectInstruction {
  type: InstructionEnum.UpdateObject;
  property: number | string | symbol;
}

export enum InstructionEnum {
  Read = 'Read',
  ReadProperty = 'ReadProperty',
  MapState = 'MapState',
  Effect = 'Effect',
  Jump = 'Jump',
  UpdateArray = 'UpdateArray',
  UpdateObject = 'UpdateObject',
  PopOutput = 'PopOutput',
  PushOutput = 'PushOutput',
  PushChildren = 'PushChildren',
  PushProperty = 'PushProperty',
  PushIndex = 'PushIndex',
  Reconcile = 'Reconcile',
  Iterate = 'Iterate',
  Advance = 'Advance',
  AdvanceRegion = 'AdvanceRegion',
  PushConditional = 'PushConditional',
  SetVisibility = 'SetVisibility',
}

interface ConditionalInstruction {
  type: InstructionEnum.PushConditional | InstructionEnum.SetVisibility;
  regionsKey: symbol;
  setVisibility?: boolean;
}

export interface IteratorRegion {
  length: number;
  items: ItemFrame[];
}

export type ItemFrame<T = any> = {
  key: T;
  length: number;
} & Record<string | symbol, any>;

interface PopOutputInstruction {
  type: InstructionEnum.PopOutput;
}

interface PushChildrenInstruction {
  type: InstructionEnum.PushChildren;
}

interface PushPropertyInstruction {
  type: InstructionEnum.PushProperty;
  prop: string | number | symbol;
}

interface PushIndexInstruction {
  type: InstructionEnum.PushIndex;
}

interface PushOutputInstruction<F = unknown> {
  type: InstructionEnum.PushOutput;
  templateLevel: number;
  output: F;
  values: Record<symbol, any>;
}
