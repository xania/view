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
  | MoveToIteratorInstruction
  | PushOutputInstruction;

export interface ReconcileInstruction {
  itemKey: symbol;
  type: InstructionEnum.Reconcile;
  regionsKey: symbol;
  source: symbol;
  key: symbol;
  // break: number;
  template: any[];
  loopBody: Instruction[];
  values?: Record<symbol, any>;
}

export interface IterateInstruction {
  // break: number;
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

export interface ArrayPosition {
  readonly offset: number;
  readonly iterators?: readonly IteratorMeta[];
}

export interface UpdateArrayInstruction extends ArrayPosition {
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
  MoveToIterator = 'MoveToIterator',
  PushConditional = 'PushConditional',
  SetVisibility = 'SetVisibility',
}

export interface IteratorMeta {
  offset: number;
  regionsKey: symbol;

  iterators?: IteratorMeta[];
}
interface ConditionalInstruction extends RegionPosition {
  type: InstructionEnum.PushConditional | InstructionEnum.SetVisibility;
}

interface MoveToIteratorInstruction extends RegionPosition {
  type: InstructionEnum.MoveToIterator;
}

interface RegionPosition {
  iterator: IteratorMeta;
  iterators?: readonly IteratorMeta[];
}

export type Region<T = any> = {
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
  offset: number;
  iterators?: readonly IteratorMeta[];
}

interface PushOutputInstruction {
  type: InstructionEnum.PushOutput;
  output: any;
  values: Record<symbol, any>;
}
