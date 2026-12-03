import type { ITextNode } from './automaton';
import type { AutomatonTemplate } from './target';
import type { Event } from './event';
import type { ArrayFragment } from './sandbox';

export type Program = Instruction[];

export type Instruction =
  | StateInstruction
  | FuncInstruction
  | SetTextInstruction
  | ReadInstruction
  | EffectInstruction
  | CloneInstruction
  | JumpInstruction
  | BranchInstruction
  | UpdateArrayInstruction
  | UpdateObjectInstruction
  | UpdateChildInstruction
  | PopOutputInstruction
  | IfVisibleInstruction
  | SelectTemplateInstruction
  | PushOutputInstruction
  | PushPropertyInstruction
  | PushChildrenInstruction
  | PushIndexInstruction
  | ReconcileInstruction
  | PushArrayFragmentInstruction
  | PushChildrenFragmentInstruction
  | EnumerateInstruction
  | AttachEventInstruction
  | PushChildInstruction
  | IterateInstruction
  | MoveToIteratorInstruction;

export interface ReconcileInstruction {
  itemKey: symbol;
  type: InstructionEnum.Reconcile;
  regions: Region[];
  source: symbol;
  key: symbol;
  break: number;
  template: any[];
}

export interface IterateInstruction {
  break: number;
  type: InstructionEnum.Iterate;
  regions: Record<string, any>[];
  offset: number;
  key: symbol;
}
export interface SetTextInstruction {
  type: InstructionEnum.SetText;
  node: ITextNode;
}

export interface StateInstruction {
  type: InstructionEnum.Write;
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

export interface CloneInstruction {
  type: InstructionEnum.Clone;
  template: {
    clone(): void;
  };
}

export interface JumpInstruction {
  type: InstructionEnum.Jump;
  steps: number;
}

export interface BranchInstruction {
  type: InstructionEnum.Branch;
  lense: symbol;
}

export interface IfVisibleInstruction {
  type: InstructionEnum.IfVisible;
  steps: number;
  node: {
    visible: boolean | void;
  };
}

export interface UpdateArrayInstruction {
  type: InstructionEnum.UpdateArray;
  index: number;
}

export interface UpdateObjectInstruction {
  type: InstructionEnum.UpdateObject;
  property: number | string | symbol;
}

export interface UpdateChildInstruction {
  type: InstructionEnum.UpdateChild;
  index: number;
}

export enum InstructionEnum {
  Write = 'Write',
  Read = 'Read',
  MapState = 'MapState',
  Effect = 'Effect',
  SetText = 'SetText',
  Show = 'Show',
  Clone = 'Clone',
  Jump = 'Jump',
  Branch = 'Branch',
  IfVisible = 'IfVisible',
  UpdateArray = 'UpdateArray',
  UpdateObject = 'UpdateObject',
  UpdateChild = 'UpdateChild',
  PopOutput = 'PopOutput',
  PushOutput = 'PushOutput',
  PushChildren = 'PushChildren',
  SelectTemplate = 'SelectTemplate',
  PushProperty = 'PushProperty',
  PushIndex = 'PushIndex',
  Reconcile = 'Reconcile',
  PushArrayFragment = 'PushArrayFragment',
  PushChildrenFragment = 'PushChildrenFragment',
  Enumerate = 'Enumerate',
  AttachEvent = 'AttachEvent',
  PushChild = 'PushChild',
  Iterate = 'Iterate',
  MoveToIterator = 'MoveToIterator',
}

export interface IteratorMeta {
  offset: number;
  regions: Region[];
}
interface MoveToIteratorInstruction {
  type: InstructionEnum.MoveToIterator;
  iterator: IteratorMeta;
  iterators: IteratorMeta[];
}

interface PushChildInstruction {
  type: InstructionEnum.PushChild;
  index: number;
}

interface AttachEventInstruction {
  type: InstructionEnum.AttachEvent;
  event: Event;
}

interface EnumerateInstruction {
  type: InstructionEnum.Enumerate;
  tpl: AutomatonTemplate;
  key: symbol;
  break: number;
  fragmentIdx: number;
  fragment?: ArrayFragment;
}

export type Region<T = any> = {
  key: T;
  length: number;
} & Record<string | symbol, any>;

interface PushArrayFragmentInstruction {
  type: InstructionEnum.PushArrayFragment;
  offset: number;
}

interface PushChildrenFragmentInstruction {
  type: InstructionEnum.PushChildrenFragment;
  offset: number;
}

interface PopOutputInstruction {
  type: InstructionEnum.PopOutput;
}

interface SelectTemplateInstruction {
  type: InstructionEnum.SelectTemplate;
  tpl: AutomatonTemplate;
  key: symbol;
  jump: number;
}

interface PushOutputInstruction {
  type: InstructionEnum.PushOutput;
  output: any[];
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
  index: number;
}
