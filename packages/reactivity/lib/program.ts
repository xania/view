export type Program = Instruction[];

export type Instruction =
  | FuncInstruction
  | ReadInstruction
  | EffectInstruction
  | JumpInstruction
  | UpdateArrayInstruction
  | UpdateObjectInstruction
  | PopOutputInstruction
  | PushPropertyInstruction
  | PushChildrenInstruction
  | PushIndexInstruction
  | ReconcileInstruction
  | IterateInstruction
  | ConditionalInstruction
  | Advancement
  | PushOutputInstruction;

export type Advancement =
  | { readonly type: InstructionEnum.Advance; readonly count: number }
  | {
      readonly type: InstructionEnum.AdvanceRegion;
      readonly regionsKey: symbol;
    };

export interface ReconcileInstruction {
  itemKey: symbol;
  type: InstructionEnum.Reconcile;
  regionsKey: symbol;
  refresh?: Program;
  /** Indexed by the template's scope level. Level zero is live output. */
  initializers: Program[];
  source: symbol;
  key: symbol;
  template: any[];
  loopBody: Instruction[];
  values?: Record<symbol, any>;
}

export interface IterateInstruction {
  type: InstructionEnum.Iterate;
  regionsKey: symbol;
  loopBody: Instruction[];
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

interface PushOutputInstruction {
  type: InstructionEnum.PushOutput;
  templateLevel: number;
  output: any;
  values: Record<symbol, any>;
}
