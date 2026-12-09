import { Automaton } from './automaton';
import { UpdateCommand } from './commands/update';
import { reconcile, ReconcileOperation } from './core/reconcile';
import { concatOptimized, appendStateRead, children } from './json-automaton';
import { events } from './json-automaton';
import {
  InstructionEnum,
  type Region,
  Program,
  type Instruction,
} from './program';
import {
  ItemState,
  Lense,
  mapValue,
  resolveRootState,
  State,
  Value,
} from './state';
import {
  AutomatonConditionalTarget,
  AutomatonTarget,
  AutomatonTargetEnum,
  cloneTemplateItem,
  ConditionalOutput,
} from './target';

const EMPTY: readonly any[] = [];

export class Sandbox {
  pushIterator(list: Lense, item: ItemState) {
    const { targetStack, automaton } = this;
    const { currentTarget } = automaton;

    if (currentTarget.type !== AutomatonTargetEnum.Array) {
      throw Error('Cannot push iterator on non-array target');
    }

    targetStack.push(currentTarget);
    const template: any[] = [];
    const regionsKey = Symbol('iterator-regions');

    let newOffset = currentTarget.output.length;
    for (const previousIterator of currentTarget.iterators) {
      for (const region of this.rootValues[previousIterator.regionsKey] ?? []) {
        newOffset -= region.length;
      }
    }

    const iterator = {
      offset: newOffset,
      regionsKey,
    };

    currentTarget.iterators.push(iterator);

    automaton.currentTarget = {
      list: list,
      item: item,
      output: currentTarget.output,
      type: AutomatonTargetEnum.Iterator,
      scope: currentTarget.scope.pushScope(item),
      template: template,
      regionsKey,
      traversal: [
        {
          type: InstructionEnum.MoveToIterator,
          iterator,
          iterators: currentTarget.iterators,
        },
      ],
    };
  }
  public targetStack: AutomatonTarget[] = [];

  constructor(public automaton: Automaton) {}

  pushConditional(visible: Lense<boolean>, initial: boolean | undefined) {
    const { automaton } = this;
    const { currentTarget } = automaton;
    this.targetStack.push(currentTarget);

    const output = new ConditionalOutput(currentTarget, initial);
    const conditionalTarget: AutomatonConditionalTarget = {
      output,
      traversal: [],
      scope: currentTarget.scope,
      type: AutomatonTargetEnum.Conditional,
    };

    const currentPatches = (currentTarget.patches ??= new Map<
      State,
      Instruction[]
    >());

    const rootKey = resolveRootState(visible);

    if (!currentPatches.has(rootKey)) {
      currentPatches.set(rootKey, []);
    }

    const stateEvent = currentPatches.get(rootKey)!;

    appendStateRead(visible, stateEvent);
    stateEvent.push({
      type: InstructionEnum.Effect,
      func: (value) => output.show(value),
    });

    this.automaton.currentTarget = conditionalTarget;
  }

  pushTarget(nextTarget: AutomatonTarget) {
    this.targetStack.push(this.automaton.currentTarget);
    this.automaton.currentTarget = nextTarget;
  }

  appendValue<T>(lense: Lense<T>, stateValue?: T) {
    const { currentTarget } = this.automaton;

    const currentPatches = (currentTarget.patches ??= new Map<
      State,
      Instruction[]
    >());

    const rootKey = resolveRootState(lense);

    if (!currentPatches.has(rootKey)) {
      currentPatches.set(rootKey, []);
    }

    const stateEvent = currentPatches.get(rootKey)!;
    appendStateRead(lense, stateEvent);

    if (currentTarget.type === AutomatonTargetEnum.Array) {
      const { iterators } = currentTarget;
      let offset = currentTarget.output.length;
      currentTarget.output.push(stateValue);

      for (const iterator of iterators) {
        const { regionsKey } = iterator;
        const regions: Region[] = this.rootValues[regionsKey];
        if (regions) {
          for (const region of regions) {
            offset -= region.length;
          }
        }
      }

      stateEvent.push({
        type: InstructionEnum.UpdateArray,
        offset: offset,
        iterators: iterators,
      });
    } else {
      const program = this.automaton.appendValue(stateValue);
      if (program) {
        stateEvent.push(...program);
      }
    }
  }

  dispatchEvent(target: any, eventName: string) {
    const eventsObject = target[events];
    if (!eventsObject) {
      throw Error('No events registered on target');
    }
    const handler = eventsObject[eventName];
    if (!handler) {
      return;
    }

    if (handler instanceof Function) {
      const result = handler.call(target);
      return this.process(result);
    }

    return this.process(handler);
  }

  process = (command?: UpdateCommand<any>): Promise<void> | void => {
    if (command instanceof Promise) {
      return command.then(this.process);
    }

    if (!(command instanceof UpdateCommand)) {
      return;
    }

    const newValue =
      command.value instanceof Function
        ? mapValue(
            this.rootValues[command.state.key] ?? command.state.initial,
            command.value
          )
        : command.value;

    return this.update(command.state, newValue);
  };

  public rootValues: Record<symbol, any> = {};

  pushArray(): boolean | void {
    const nextTarget = this.automaton.appendArray();
    if (!nextTarget) {
      return;
    }

    this.pushTarget(nextTarget);
    return true;
  }

  pushChildren() {
    this.pushTarget(this.automaton.pushChildren());
  }

  appendObject(type?: string, eventsObject?: Record<string, Function>): void {
    const objectTarget = this.automaton.appendObject(type, eventsObject);

    this.pushTarget(objectTarget);
  }

  selectProperty(prop: string) {
    this.automaton.selectProperty(prop);
  }

  popTarget(): void {
    if (this.targetStack.length === 0) {
      throw Error('cannot pop out root');
    }

    const { currentTarget } = this.automaton;
    const { patches, init } = currentTarget;
    const parentTarget = this.targetStack.pop()!;

    if (currentTarget.type === AutomatonTargetEnum.Iterator) {
      const itemState = currentTarget.item;
      const itemPatchProgram: readonly Instruction[] =
        currentTarget.patches?.get(itemState) ?? EMPTY;

      const parentPatches = (parentTarget.patches ??= new Map<
        State<any>,
        Instruction[]
      >());

      const listRootState = resolveRootState(currentTarget.list);

      if (!parentPatches.has(listRootState)) {
        parentPatches.set(listRootState, []);
      }

      const loopBody = [...(init ?? EMPTY), ...itemPatchProgram];
      const listProgram = appendStateRead(currentTarget.list, []);
      listProgram.push(
        ...currentTarget.traversal,
        {
          type: InstructionEnum.Reconcile,
          regionsKey: currentTarget.regionsKey,
          source: currentTarget.list.key,
          break: loopBody.length + 1,
          key: Symbol('reconcile-key'),
          template: currentTarget.template,
          itemKey: itemState.key,
        },
        ...loopBody,
        { type: InstructionEnum.Jump, steps: -loopBody.length - 2 }
      );
      parentPatches.get(listRootState)!.push(...listProgram);

      (parentTarget.init ??= []).push(...listProgram);
    } else if (init && parentTarget.scope.enclosingItem) {
      const parentInit = (parentTarget.init ??= []);
      parentInit.push(...currentTarget.traversal, ...init);

      let depth = getDepth(currentTarget.traversal);
      while (depth--) {
        parentInit.push({ type: InstructionEnum.PopOutput });
      }
    }

    if (patches) {
      for (const [state, updates] of patches) {
        const parentPatches = (parentTarget.patches ??= new Map());

        if (state.scope.level <= currentTarget.scope.level) {
          if (currentTarget.type === AutomatonTargetEnum.Iterator) {
            const program: Instruction[] = [
              ...currentTarget.traversal,
              {
                type: InstructionEnum.Iterate,
                regionsKey: currentTarget.regionsKey,
                break: updates.length + 1,
                key: Symbol('region-key'),
              },
              ...updates,
              {
                type: InstructionEnum.Jump,
                steps: -(updates.length + 2),
              },
            ];

            if (parentPatches.has(state)) {
              const statePatches = parentPatches.get(state)!;
              statePatches.push(...program);
            } else {
              parentPatches.set(state, program.slice());
            }
          } else {
            const program: Instruction[] = currentTarget.traversal.slice();
            concatOptimized(program, updates);

            let depth = getDepth(currentTarget.traversal);
            while (depth--) {
              program.push({ type: InstructionEnum.PopOutput });
            }

            if (parentPatches.has(state)) {
              const statePatches = parentPatches.get(state)!;
              statePatches.push(...program);
            } else {
              parentPatches.set(state, program.slice());
            }
          }
        }
      }
    }

    this.automaton.currentTarget = parentTarget;
  }

  update<T>(
    state: State<T>,
    newValue: Value<T>,
    initialize: boolean = false
  ): void | Promise<void> {
    const { rootValues } = this;
    const oldValue = rootValues[state.key];
    const patches = this.automaton.currentTarget.patches;

    if (!patches) return;
    const program = patches.get(state);
    if (!program) return;

    if (!initialize && oldValue === newValue) {
      return;
    }

    const execState = this.createExecuteState(rootValues);

    if (newValue instanceof Promise) {
      return newValue.then((resolved) => {
        rootValues[state.key] = resolved;
        return this.execute(program, execState, resolved);
      });
    } else {
      rootValues[state.key] = newValue;
      return this.execute(program, execState, newValue);
    }
  }

  private createExecuteState(values: Record<symbol, any>): ExecuteState {
    const { currentTarget } = this.automaton;
    return {
      currentOutput: currentTarget.output,
      outputStack: [],
      values,
      valuesStack: [],
      memory: {},
    };
  }

  execute(
    program: Program,
    exec: ExecuteState,
    currentValue?: any
  ): void | Promise<void> {
    let memory: Record<symbol, any> | undefined = exec?.memory;

    if (currentValue instanceof Promise) {
      return currentValue.then((resolved) => {
        return this.execute(program, exec, resolved);
      });
    }

    for (
      let instructionIdx = exec?.instructionIdx ?? 0;
      instructionIdx < program.length;
      instructionIdx++
    ) {
      const instruction = program[instructionIdx];

      const { type } = instruction;
      switch (type) {
        case InstructionEnum.Read:
          currentValue = execValue(exec, instruction.key);
          if (currentValue === undefined) {
            currentValue = instruction.initial;
          }
          break;
        case InstructionEnum.MapState:
          currentValue = instruction.func(currentValue);
          exec.values[instruction.targetKey] = currentValue;
          break;
        case InstructionEnum.UpdateArray:
          let { offset, iterators: updateArrayIterators } = instruction;

          if (updateArrayIterators) {
            for (const iterator of updateArrayIterators) {
              if (iterator.offset <= offset) {
                const regions: Region[] =
                  exec.values[iterator.regionsKey] ?? EMPTY;
                for (const region of regions) {
                  offset += region.length;
                }
              }
            }
          }

          if (exec.currentOutput instanceof Array) {
            exec.currentOutput[offset + (exec.offset ?? 0)] = currentValue;
          } else if (exec.currentOutput instanceof ArrayFragment) {
            const idx = exec.currentOutput.offset + offset;
            exec.currentOutput.output[idx] = currentValue;
          } else {
            throw Error('not an array');
          }
          break;
        case InstructionEnum.Effect:
          const { func } = instruction;
          func(currentValue);
          break;
        case InstructionEnum.UpdateObject:
          const { property } = instruction;

          if (exec.currentOutput instanceof Array) {
            throw Error('not an object');
          } else if (
            'update' in exec.currentOutput &&
            exec.currentOutput.update instanceof Function
          ) {
            exec.currentOutput.update(property, currentValue);
          } else {
            exec.currentOutput[property] = currentValue;
          }
          break;

        case InstructionEnum.Jump:
          instructionIdx += instruction.steps;
          break;

        case InstructionEnum.PopOutput:
          popFromStack(exec);
          break;

        case InstructionEnum.PushProperty:
          if (
            exec.currentOutput instanceof ArrayFragment ||
            exec.currentOutput instanceof Array
          ) {
            throw Error('Invalid operation: Array or region not expected');
          }

          pushToStack(exec, exec.currentOutput[instruction.prop]);
          break;

        case InstructionEnum.PushChildren:
          pushToStack(exec, exec.currentOutput[children]);
          break;

        case InstructionEnum.PushIndex:
          if (exec.currentOutput instanceof ArrayFragment) {
            const idx = exec.currentOutput.offset + instruction.index;
            pushToStack(exec, exec.currentOutput.output[idx]);
          } else {
            const idx = (exec.offset ?? 0) + instruction.index;
            pushToStack(exec, exec.currentOutput[idx]);
          }
          break;

        case InstructionEnum.MoveToIterator:
          const { iterator, iterators } = instruction;

          let iterOffset = iterator.offset;
          for (const iter of iterators) {
            if (iter === iterator) {
              break;
            } else {
              for (const region of exec.values[iter.regionsKey] ?? []) {
                iterOffset += region.length;
              }
            }
          }

          exec.offset = iterOffset;
          break;

        case InstructionEnum.Iterate: {
          const key = instruction.key;
          let cursor: { regions: Region[]; index: number } = exec.memory[key];
          if (!cursor) {
            const regions: Region[] = exec.values[instruction.regionsKey] ?? [];
            if (!regions.length) {
              instructionIdx += instruction.break;
              break;
            }
            cursor = exec.memory[key] = { regions, index: 0 };
            exec.valuesStack.push(exec.values);
          } else {
            exec.offset =
              (exec.offset ?? 0) + cursor.regions[cursor.index].length;
            cursor.index++;
          }
          if (cursor.index < cursor.regions.length) {
            exec.values = cursor.regions[cursor.index];
          } else {
            delete exec.memory[key];
            exec.values = exec.valuesStack.pop();
            instructionIdx += instruction.break;
          }
          break;
        }

        case InstructionEnum.Reconcile:
          const { key: reconcileKey } = instruction;

          const { currentTarget } = this.automaton;
          if (currentTarget.type !== AutomatonTargetEnum.Array) {
            throw Error(
              ' Reconcile instruction can only be executed on an array target, found ' +
                currentTarget.type
            );
          }

          const reconciliation: {
            regions: Region[];
            operations: ReconcileOperation[];
            index: number;
          } = (memory[reconcileKey] ??= (() => {
            const regions: Region[] = (exec.values[instruction.regionsKey] ??=
              []);
            exec.valuesStack.push(exec.values);
            return {
              regions,
              index: 0,
              operations: reconcile(currentValue ?? [], regions, {
                length: instruction.template.length,
                offset: exec.offset ?? 0,
                itemKey: instruction.itemKey,
              }),
            };
          })());

          while (true) {
            const operation = reconciliation.operations[reconciliation.index++];
            if (!operation) {
              memory[reconcileKey] = null;
              instructionIdx += instruction.break;
              exec.values = exec.valuesStack.pop();
              break;
            }

            if (operation.type === 'insert') {
              const { index, offset: insertOffset } = operation;
              const clone = instruction.template.map(cloneTemplateItem);
              const region = reconciliation.regions[index];

              exec.currentOutput.splice(insertOffset, 0, ...clone);
              exec.offset = insertOffset;
              exec.values = region;

              break;
            } else if (operation.type === 'update') {
              const { value, index, offset: updateOffset } = operation;
              const region = reconciliation.regions[index];
              region.key = value;
              exec.offset = updateOffset;
              exec.values = region;

              break;
            } else if (operation.type === 'remove') {
              const { offset: removeOffset, length: regionLength } = operation;
              exec.currentOutput.splice(removeOffset, regionLength);
            } else if (operation.type === 'move') {
              const { to, fromOffset, toOffset } = operation;

              const region = reconciliation.regions[to];

              const items = exec.currentOutput.splice(
                fromOffset,
                region.length
              );

              exec.currentOutput.splice(toOffset, 0, ...items);
            }
          }

          break;

        default:
          const unsupportedType = InstructionEnum[type];
          console.warn(`instruction type not supported ${unsupportedType}`);
          break;
      }

      if (currentValue instanceof Promise) {
        return currentValue.then((resolved) => {
          exec.instructionIdx = instructionIdx + 1;
          return this.execute(program, exec, resolved);
        });
      }
    }
  }
}

export interface ExecuteState {
  offset?: number;
  currentOutput: any;
  instructionIdx?: number;
  memory: Record<symbol, any>;
  outputStack?: Array<{
    offset?: number;
    output: any;
    values: Record<symbol, any>;
  }>;
  values: Record<symbol | number, any>;
  valuesStack: any[];
}

function pushToStack(state: ExecuteState, output: any) {
  if (state.outputStack === undefined) {
    state.outputStack = [
      {
        output: state.currentOutput,
        values: state.values,
        offset: state.offset,
      },
    ];
  } else {
    state.outputStack.push({
      output: state.currentOutput,
      values: state.values,
      offset: state.offset,
    });
  }

  const currentOutput =
    output instanceof Function ? output(state.values) : output;

  if (currentOutput instanceof Array) {
    state.offset = 0;
  } else {
    state.offset = undefined;
  }

  if (!output) {
    throw Error('Failed to push output: output is undefined');
  }

  state.currentOutput = output;
}

function popFromStack(state: ExecuteState) {
  if (state.outputStack === undefined || state.outputStack.length === 0) {
    throw Error('Output stack underflow');
  }
  const frame = state.outputStack.pop()!;
  state.currentOutput = frame.output;
  state.values = frame.values;
  state.offset = frame.offset;
}

export class ArrayFragment {
  constructor(
    public output: any[],
    public offset: number
  ) {}
}

function execValue(exec: ExecuteState, key: symbol) {
  const value = exec.values[key];
  if (value !== undefined) {
    return value;
  }

  let index = exec.valuesStack.length;
  while (index--) {
    const values = exec.valuesStack[index];
    const value = values[key];
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

function getDepth(traversal: Instruction[]) {
  let depth = 0;
  for (const instruction of traversal) {
    if (
      instruction.type === InstructionEnum.PushIndex ||
      instruction.type === InstructionEnum.PushProperty ||
      instruction.type === InstructionEnum.PushChildren
    ) {
      depth++;
    }
    if (instruction.type === InstructionEnum.PopOutput) {
      depth--;
    }
  }

  return depth;
}
