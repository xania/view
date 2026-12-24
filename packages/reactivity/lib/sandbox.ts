import { Automaton } from './automaton';
import { UpdateCommand } from './commands/update';
import { reconcile } from './core/reconcile';
import {
  concatOptimized,
  appendStateRead,
  children,
  JsonAutomaton,
} from './json-automaton';
import { events } from './json-automaton';
import {
  InstructionEnum,
  type IteratorMeta,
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
  AutomatonIteratorTarget,
  AutomatonTarget,
  AutomatonTargetEnum,
  cloneTemplateItem,
  ConditionalOutput,
} from './target';

const EMPTY: readonly any[] = [];

export class Sandbox {
  constructor(public automaton: JsonAutomaton) {}

  popIterator(items?: any[] | void): Promise<any> | void {
    const { currentTarget: prevTarget } = this.automaton;

    if (prevTarget.type !== AutomatonTargetEnum.Iterator) {
      throw Error('Cannot push items on non-iterator target');
    }
    this.popTarget();
    const { currentTarget: parentTarget } = this.automaton;

    if (
      parentTarget.type !== AutomatonTargetEnum.Array &&
      parentTarget.type !== AutomatonTargetEnum.Iterator
    ) {
      throw Error(`Unexpected parent target '${parentTarget.type}'`);
    }

    if (items) {
      const {
        item: itemState,
        template,
        regionsKey,
        values: prevValues,
      } = prevTarget;

      const regions: Region[] = [];
      const values = (parentTarget.values ??= {});
      for (const k of Reflect.ownKeys(prevValues)) {
        values[k as symbol] = prevValues[k as symbol];
      }

      values[regionsKey] = regions;

      const itemPatches = prevTarget.patches?.get(itemState);
      const iterator = items[Symbol.iterator]();

      const appendClone = (clone: any[]) => {
        switch (parentTarget.type) {
          case AutomatonTargetEnum.Array:
            parentTarget.output.push(...clone);
            break;
          case AutomatonTargetEnum.Iterator:
            parentTarget.template.push(...clone);
            parentTarget.offset += prevTarget.offset;
            break;
          default:
            throw Error('Cannot append elements to target');
        }
      };

      const valuesStack = [parentTarget.values];

      const processItems = (): Promise<void> | void => {
        for (let next = iterator.next(); !next.done; next = iterator.next()) {
          const item = next.value;
          const region: Region = {
            key: item,
            [itemState.key]: item,
            length: template.length,
          };

          for (const k of Reflect.ownKeys(prevValues)) {
            region[k as symbol] = cloneTemplateItem(prevValues[k as symbol]);
          }
          regions.push(region);

          const clone = template.map(cloneTemplateItem);

          if (itemPatches) {
            const exec: ExecuteState = {
              currentOutput: clone,
              memory: {},
              values: region,
              valuesStack: valuesStack,
              outputStack: [],
              instructionIdx: 0,
              offset: 0,
            };

            const res = this.execute(itemPatches, exec, item);
            if (res instanceof Promise) {
              return res.then(() => {
                appendClone(clone);
                return processItems();
              });
            }
          }

          appendClone(clone);
        }
      };

      return processItems();
    }
  }

  pushIterator(list: Lense, item: ItemState) {
    const { targetStack, automaton } = this;
    const { currentTarget } = automaton;

    if (
      currentTarget.type !== AutomatonTargetEnum.Array &&
      currentTarget.type !== AutomatonTargetEnum.Iterator
    ) {
      throw Error('Cannot push iterator on non-array target');
    }

    targetStack.push(currentTarget);

    const regionsKey = Symbol('iterator-regions');

    const iterator = {
      offset: currentTarget.offset,
      regionsKey,
    };

    const parentIterators =
      currentTarget.type === AutomatonTargetEnum.Iterator
        ? currentTarget.iterator.iterators
        : currentTarget.iterators;

    const nextTarget: AutomatonIteratorTarget = {
      type: AutomatonTargetEnum.Iterator,
      list: list,
      item: item,
      iterator: iterator,
      scope: item.scope,
      template: [],
      offset: 0,
      regionsKey,
      values: {}, // template values
      traversal: [
        {
          type: InstructionEnum.MoveToIterator,
          iterator,
          iterators: parentIterators,
        },
      ],
    };

    if (parentIterators) {
      parentIterators.push(iterator);
    } else if (currentTarget.type === AutomatonTargetEnum.Iterator) {
      currentTarget.iterator.iterators = [iterator];
    } else {
      currentTarget.iterators = [iterator];
    }

    automaton.currentTarget = nextTarget;
  }
  public targetStack: AutomatonTarget[] = [];

  pushConditional(visible: Lense<boolean>, initial: boolean | undefined) {
    const { automaton } = this;
    const { currentTarget } = automaton;

    if (currentTarget.type !== AutomatonTargetEnum.Array) {
      throw Error('Cannot push iterator on non-array target');
    }

    this.targetStack.push(currentTarget);

    const output = new ConditionalOutput(currentTarget, initial);
    const conditionalTarget: AutomatonConditionalTarget = {
      output,
      traversal: [],
      scope: currentTarget.scope,
      type: AutomatonTargetEnum.Conditional,
      values: currentTarget.values,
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
    const program = this.automaton.appendValue(stateValue);

    if (program) {
      const currentPatches = (this.automaton.currentTarget.patches ??= new Map<
        State,
        Instruction[]
      >());

      const rootKey = resolveRootState(lense);

      if (!currentPatches.has(rootKey)) {
        currentPatches.set(rootKey, []);
      }

      const stateEvent = currentPatches.get(rootKey)!;
      appendStateRead(lense, stateEvent);

      stateEvent.push(...program);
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
            this.automaton.rootValues[command.state.key] ??
              command.state.initial,
            command.value
          )
        : command.value;

    return this.update(command.state, newValue);
  };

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

      const parentPatches = (parentTarget.patches ??= new Map<
        State<any>,
        Instruction[]
      >());

      const listRootState = resolveRootState(currentTarget.list);

      if (!parentPatches.has(listRootState)) {
        parentPatches.set(listRootState, []);
      }

      const loopBody = [...(init ?? EMPTY)];
      if (patches) {
        for (const [state, updates] of patches) {
          if (state instanceof ItemState) {
            loopBody.push(...updates);
          }
        }
      }

      const values = (parentTarget.values ??= {});

      const listProgram = appendStateRead(currentTarget.list, []);
      listProgram.push(
        ...currentTarget.traversal,
        {
          type: InstructionEnum.Reconcile,
          regionsKey: currentTarget.regionsKey,
          source: currentTarget.list.key,
          // break: loopBody.length + 1,
          key: Symbol('reconcile-key'),
          template: currentTarget.template,
          itemKey: itemState.key,
          loopBody: loopBody,
          values,
        }
        // ...loopBody,
        // { type: InstructionEnum.Jump, steps: -loopBody.length - 2 },
        // { type: InstructionEnum.PopOutput }
      );
      parentPatches.get(listRootState)!.push(...listProgram);

      (parentTarget.init ??= []).push(...listProgram);
    } else if (init) {
      const parentInit = (parentTarget.init ??= []);
      parentInit.push(...currentTarget.traversal, ...init);

      let depth = getDepth(currentTarget.traversal);
      while (depth--) {
        parentInit.push({ type: InstructionEnum.PopOutput });
      }

      //      parentTarget.values = currentTarget.values;
    }

    if (patches) {
      for (const [state, updates] of patches) {
        const parentPatches = (parentTarget.patches ??= new Map());

        if (state.scope.level <= currentTarget.scope.level) {
          if (currentTarget.type === AutomatonTargetEnum.Iterator) {
            const program: Instruction[] = [];

            program.push(
              {
                type: InstructionEnum.PushOutput,
                output: currentTarget.template,
                values: {},
              },
              ...updates,
              {
                type: InstructionEnum.PopOutput,
              }
            );
            program.push(
              ...currentTarget.traversal,
              {
                type: InstructionEnum.Iterate,
                regionsKey: currentTarget.regionsKey,
                key: Symbol('cursor-key'),
                loopBody: updates,
              },
              { type: InstructionEnum.PopOutput }
            );

            if (parentPatches.has(state)) {
              const statePatches = parentPatches.get(state)!;
              statePatches.push(...program);
            } else {
              parentPatches.set(state, program);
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
              parentPatches.set(state, program);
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
    const { rootValues } = this.automaton;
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
      currentOutput:
        currentTarget.type === AutomatonTargetEnum.Iterator
          ? currentTarget.template
          : currentTarget.output,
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
          const offset =
            (exec.offset ?? 0) +
            instruction.offset +
            iteratorWidth(
              instruction.iterators,
              exec.values,
              instruction.offset
            );

          if (exec.currentOutput instanceof Array) {
            exec.currentOutput[offset] = currentValue;
            // } else if (exec.currentOutput instanceof ArrayFragment) {
            //   const idx = exec.currentOutput.offset + offset;
            //   exec.currentOutput.output[idx] = currentValue;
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

        case InstructionEnum.PushOutput:
          pushToStack(exec, instruction.output);

          exec.valuesStack = [...exec.valuesStack, exec.values];
          exec.values = instruction.values;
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
          const index =
            instruction.offset +
            iteratorWidth(
              instruction.iterators,
              exec.values,
              instruction.offset
            );
          // if (exec.currentOutput instanceof ArrayFragment) {
          //   const idx = exec.currentOutput.offset + index;
          //   pushToStack(exec, exec.currentOutput.output[idx]);
          // } else {
          const idx = (exec.offset ?? 0) + index;
          pushToStack(exec, exec.currentOutput[idx]);
          // }
          break;

        case InstructionEnum.MoveToIterator:
          const { iterator, iterators } = instruction;

          const base = exec.offset ?? 0;
          pushToStack(exec, exec.currentOutput);
          exec.offset =
            base +
            iterator.offset +
            iteratorWidth(iterators, exec.values, iterator.offset, iterator);
          break;

        case InstructionEnum.Iterate:
          const iterateRegions: Region[] | undefined = execValue(
            exec,
            instruction.regionsKey
          );

          let prevRegion: Region | undefined;
          exec.valuesStack.push(exec.values);
          for (const region of iterateRegions ?? []) {
            exec.offset = (exec.offset ?? 0) + (prevRegion?.length ?? 0);
            exec.values = region;

            this.execute(instruction.loopBody, exec, region.key);

            prevRegion = region;
          }
          exec.values = exec.valuesStack.pop();

          // const key = instruction.key;
          // let cursor: { regions: Region[]; index: number } = exec.memory[key];
          // if (!cursor) {
          //   const regions: Region[] | undefined = execValue(
          //     exec,
          //     instruction.regionsKey
          //   );
          //   if (!regions?.length) {
          //     instructionIdx += instruction.break;
          //     break;
          //   }
          //   cursor = exec.memory[key] = { regions, index: 0 };
          //   exec.valuesStack.push(exec.values);
          // } else {
          //   exec.offset =
          //     (exec.offset ?? 0) + cursor.regions[cursor.index].length;
          //   cursor.index++;
          // }
          // if (cursor.index < cursor.regions.length) {
          //   exec.values = cursor.regions[cursor.index];
          // } else {
          //   delete exec.memory[key];
          //   exec.values = exec.valuesStack.pop();
          //   instructionIdx += instruction.break;
          // }
          break;

        case InstructionEnum.Reconcile:
          // const { currentTarget } = this.automaton;
          // if (currentTarget.type !== AutomatonTargetEnum.Array) {
          //   throw Error(
          //     ' Reconcile instruction can only be executed on an array target, found ' +
          //       currentTarget.type
          //   );
          // }

          exec.valuesStack.push(exec.values);

          const regions: Region[] =
            execValue(exec, instruction.regionsKey) ??
            (exec.values[instruction.regionsKey] ??= []);

          const operations = reconcile(currentValue ?? [], regions, {
            length: instruction.template.length,
            offset: exec.offset ?? 0,
            itemKey: instruction.itemKey,
          });
          for (const operation of operations) {
            if (operation.type === 'insert') {
              const { index, offset: insertOffset } = operation;
              const clone = instruction.template.map(cloneTemplateItem);
              const region = regions[index];
              region.length = clone.length;
              exec.values = region;
              exec.currentOutput.splice(insertOffset, 0, ...clone);
              exec.offset = insertOffset;

              this.execute(instruction.loopBody, exec, operation.value);
              // exec.offset = insertOffset;
            } else if (operation.type === 'update') {
              const { value, index, offset: updateOffset } = operation;
              const region = regions[index];
              exec.offset = updateOffset;
              exec.values = region;

              this.execute(instruction.loopBody, exec, value);
            } else if (operation.type === 'remove') {
              const { offset: removeOffset, length: regionLength } = operation;
              exec.currentOutput.splice(removeOffset, regionLength);
            } else if (operation.type === 'move') {
              const { to, fromOffset, toOffset } = operation;
              const region = regions[to];
              const items = exec.currentOutput.splice(
                fromOffset,
                region.length
              );
              exec.currentOutput.splice(toOffset, 0, ...items);
            }
          }

          popFromStack(exec);

          // const reconciliation: {
          //   regions: Region[];
          //   operations: ReconcileOperation[];
          //   index: number;
          // } = (memory[reconcileKey] ??= (() => {
          //   const regions: Region[] = (exec.values[instruction.regionsKey] ??=
          //     []);
          //   exec.valuesStack.push(exec.

          //   );
          //   return {
          //     regions,
          //     index: 0,
          //     operations: reconcile(currentValue ?? [], regions, {
          //       length: instruction.template.length,
          //       offset: exec.offset ?? 0,
          //       itemKey: instruction.itemKey,
          //     }),
          //   };
          // })());

          // while (true) {
          //   const operation = reconciliation.operations[reconciliation.index++];
          //   if (!operation) {
          //     memory[reconcileKey] = null;
          //     instructionIdx += instruction.break;
          //     exec.values = exec.valuesStack.pop();
          //     break;
          //   }

          //   if (operation.type === 'insert') {
          //     const { index, offset: insertOffset } = operation;
          //     const clone = instruction.template.map(cloneTemplateItem);
          //     const region = reconciliation.regions[index];

          //     exec.currentOutput.splice(insertOffset, 0, ...clone);
          //     exec.offset = insertOffset;
          //     exec.values = region;

          //     break;
          //   } else if (operation.type === 'update') {
          //     const { value, index, offset: updateOffset } = operation;
          //     const region = reconciliation.regions[index];
          //     region.key = value;
          //     exec.offset = updateOffset;
          //     exec.values = region;

          //     break;
          //   } else if (operation.type === 'remove') {
          //     const { offset: removeOffset, length: regionLength } = operation;
          //     exec.currentOutput.splice(removeOffset, regionLength);
          //   } else if (operation.type === 'move') {
          //     const { to, fromOffset, toOffset } = operation;

          //     const region = reconciliation.regions[to];

          //     const items = exec.currentOutput.splice(
          //       fromOffset,
          //       region.length
          //     );

          //     exec.currentOutput.splice(toOffset, 0, ...items);
          //   }
          // }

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
    valuesStack: any[];
    offset?: number;
    output: any;
    values: Record<symbol, any>;
  }>;
  values: Record<symbol | number, any>;
  valuesStack: any[];
}

function iteratorWidth(
  iterators: readonly IteratorMeta[] | undefined,
  values: Record<symbol, any>,
  templateOffset = Infinity,
  stopBefore?: IteratorMeta
) {
  let width = 0;
  for (const iterator of iterators ?? EMPTY) {
    // Adjacent iterators can share a template offset. Only earlier ones count.
    if (iterator === stopBefore || iterator.offset > templateOffset) {
      break;
    }
    const regions: Region[] = values[iterator.regionsKey] ?? EMPTY;
    for (const region of regions) {
      width += region.length;
    }
    if (iterator.iterators) {
      width += iteratorWidth(iterator.iterators, values);
    }
  }
  return width;
}

function pushToStack(state: ExecuteState, output: any) {
  if (state.outputStack === undefined) {
    state.outputStack = [
      {
        output: state.currentOutput,
        values: state.values,
        offset: state.offset,
        valuesStack: state.valuesStack,
      },
    ];
  } else {
    state.outputStack.push({
      output: state.currentOutput,
      values: state.values,
      offset: state.offset,
      valuesStack: state.valuesStack,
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
  state.valuesStack = frame.valuesStack;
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
