import { Automaton } from './automaton';
import { UpdateCommand } from './commands/update';
import { reconcile } from './core/reconcile';
import { concatOptimized, appendStateRead, children } from './json-automaton';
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
  AutomatonTarget,
  AutomatonTargetEnum,
  cloneTemplateItem,
} from './target';

const EMPTY: readonly any[] = [];

interface ConditionalRegion {
  length: number;
  hidden?: any[];
}

export class Sandbox {
  private readonly rootValues: Record<symbol, any>;

  constructor(public automaton: Automaton) {
    this.rootValues = automaton.currentTarget.values;
  }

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
      parentTarget.values[regionsKey] = regions;

      const itemPatches = prevTarget.patches?.get(itemState);
      const iterator = items[Symbol.iterator]();

      const appendClone = (clone: any[]) => {
        switch (parentTarget.type) {
          case AutomatonTargetEnum.Array:
            parentTarget.output.push(...clone);
            break;
          case AutomatonTargetEnum.Iterator:
            parentTarget.template.push(...clone);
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

          copyTemplateRegions(region, prevValues);
          regions.push(region);

          const clone = template.map(cloneTemplateItem);

          if (itemPatches) {
            const exec: ExecuteState = {
              currentOutput: clone,
              memory: {},
              values: region,
              valuesStack: valuesStack,
              outputStack: [],
              offset: 0,
            };

            const res = this.executeItem(itemPatches, exec, region);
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

  public targetStack: AutomatonTarget[] = [];

  private registerRegion() {
    const { currentTarget } = this.automaton;
    if (
      currentTarget.type !== AutomatonTargetEnum.Array &&
      currentTarget.type !== AutomatonTargetEnum.Iterator
    ) {
      throw Error('A dynamic region requires an array or iterator target');
    }

    const owner =
      currentTarget.type === AutomatonTargetEnum.Iterator
        ? currentTarget.iterator
        : currentTarget;
    const iterators = (owner.iterators ??= []);
    const iterator = {
      offset: currentTarget.offset,
      regionsKey: Symbol('regions'),
    };
    iterators.push(iterator);
    return { parent: currentTarget, position: { iterator, iterators } };
  }

  pushIterator(list: Lense, item: ItemState) {
    const { position } = this.registerRegion();
    this.pushTarget({
      type: AutomatonTargetEnum.Iterator,
      list,
      item,
      iterator: position.iterator,
      scope: item.scope,
      template: [],
      offset: 0,
      regionsKey: position.iterator.regionsKey,
      values: {},
      traversal: [{ type: InstructionEnum.MoveToIterator, ...position }],
    });
  }

  pushConditional(visible: Lense<boolean>, initial: boolean | undefined) {
    const { parent, position } = this.registerRegion();
    const region: ConditionalRegion = { length: 0 };
    parent.values[position.iterator.regionsKey] = [region];

    const patches = (parent.patches ??= new Map<State, Program>());
    const state = resolveRootState(visible);
    const program = patches.get(state) ?? [];
    appendStateRead(visible, program);
    program.push({ type: InstructionEnum.SetVisibility, ...position });
    patches.set(state, program);

    // Visible bodies stream into the parent. Hidden ones receive the same
    // instructions against a detached array until they become visible.
    const parentOutput =
      parent.type === AutomatonTargetEnum.Iterator
        ? parent.template
        : parent.output;
    const output = initial ? parentOutput : (region.hidden = []);
    const start = output.length;
    this.pushTarget({
      type: AutomatonTargetEnum.Array,
      scope: parent.scope,
      values: parent.values,
      offset: 0,
      output,
      traversal: [{ type: InstructionEnum.PushConditional, ...position }],
    });
    return () => {
      if (initial) region.length = output.length - start;
      this.popTarget();
    };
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
            this.rootValues[command.state.key] ?? command.state.initial,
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
          // Keep the live region arrays, excluding mapped values added later.
          values: { ...currentTarget.values },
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

        if (state.scope.level <= parentTarget.scope.level) {
          if (currentTarget.type === AutomatonTargetEnum.Iterator) {
            const program: Instruction[] = [];

            program.push(
              {
                type: InstructionEnum.PushOutput,
                output: currentTarget.template,
                values: currentTarget.values,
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

  private executeItem(program: Program, exec: ExecuteState, region: Region) {
    const output = exec.currentOutput;
    const before = output.length;
    exec.values = region;
    const pending = this.execute(program, exec, region.key);
    const finish = () => {
      region.length += output.length - before;
    };
    if (pending) return pending.then(finish);
    finish();
  }

  execute(
    program: Program,
    exec: ExecuteState,
    currentValue?: any,
    start = 0
  ): void | Promise<void> {
    if (currentValue instanceof Promise) {
      return currentValue.then((resolved) => {
        return this.execute(program, exec, resolved, start);
      });
    }

    for (
      let instructionIdx = start;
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
        case InstructionEnum.PushConditional:
        case InstructionEnum.SetVisibility: {
          const { iterator, iterators } = instruction;
          const offset =
            (exec.offset ?? 0) +
            iterator.offset +
            iteratorWidth(iterators, exec.values, iterator.offset, iterator);
          if (type === InstructionEnum.MoveToIterator) {
            pushToStack(exec, exec.currentOutput);
            exec.offset = offset;
            break;
          }

          const region: ConditionalRegion = exec.values[iterator.regionsKey][0];
          if (type === InstructionEnum.PushConditional) {
            if (region.hidden) {
              pushToStack(exec, region.hidden);
            } else {
              pushToStack(exec, exec.currentOutput, region);
              exec.offset = offset;
            }
          } else if (currentValue && region.hidden) {
            exec.currentOutput.splice(offset, 0, ...region.hidden);
            region.length = region.hidden.length;
            region.hidden = undefined;
          } else if (!currentValue && !region.hidden) {
            region.hidden = exec.currentOutput.splice(offset, region.length);
            region.length = 0;
          }
          break;
        }

        case InstructionEnum.Iterate: {
          const regions: Region[] = exec.values[instruction.regionsKey] ?? [];
          exec.valuesStack.push(exec.values);
          const pending = runSequentially(regions, (region, index) => {
            if (index > 0) {
              exec.offset = (exec.offset ?? 0) + regions[index - 1].length;
            }
            return this.executeItem(instruction.loopBody, exec, region);
          });
          if (pending) {
            return pending.then(() => {
              exec.values = exec.valuesStack.pop();
              return this.execute(
                program,
                exec,
                currentValue,
                instructionIdx + 1
              );
            });
          }
          exec.values = exec.valuesStack.pop();
          break;
        }

        case InstructionEnum.Reconcile: {
          const regions: Region[] = (exec.values[instruction.regionsKey] ??=
            []);

          const operations = reconcile(currentValue ?? [], regions, {
            length: instruction.template.length,
            offset: exec.offset ?? 0,
            itemKey: instruction.itemKey,
          });
          exec.valuesStack = [...exec.valuesStack, exec.values];
          // Reconcile plans offsets before nested patches change item widths.
          let plannedLength = exec.currentOutput.length;
          const pending = runSequentially(operations, (operation) => {
            const shift = exec.currentOutput.length - plannedLength;
            if (operation.type === 'remove') {
              exec.currentOutput.splice(
                operation.offset + shift,
                operation.length
              );
              plannedLength -= operation.length;
              return;
            }
            if (operation.type === 'move') {
              const { to, fromOffset, toOffset } = operation;
              const items = exec.currentOutput.splice(
                fromOffset + shift,
                regions[to].length
              );
              exec.currentOutput.splice(toOffset + shift, 0, ...items);
              return;
            }

            const region = regions[operation.index];
            exec.offset = operation.offset + shift;
            if (operation.type === 'insert') {
              const clone = instruction.template.map(cloneTemplateItem);
              if (instruction.values)
                copyTemplateRegions(region, instruction.values);
              region.length = clone.length;
              exec.currentOutput.splice(exec.offset, 0, ...clone);
              plannedLength += clone.length;
            }
            return this.executeItem(instruction.loopBody, exec, region);
          });
          if (pending) {
            return pending.then(() => {
              popFromStack(exec);
              return this.execute(
                program,
                exec,
                currentValue,
                instructionIdx + 1
              );
            });
          }
          popFromStack(exec);
          break;
        }

        default:
          const unsupportedType = InstructionEnum[type];
          console.warn(`instruction type not supported ${unsupportedType}`);
          break;
      }

      if (currentValue instanceof Promise) {
        return currentValue.then((resolved) => {
          return this.execute(program, exec, resolved, instructionIdx + 1);
        });
      }
    }
  }
}

function copyTemplateRegions(region: Region, values: Record<symbol, any>) {
  for (const key of Object.getOwnPropertySymbols(values)) {
    region[key] = cloneTemplateItem(values[key]);
  }
}

// Keep synchronous patches synchronous and pause before reusing the item frame.
function runSequentially<T>(
  items: readonly T[],
  visit: (item: T, index: number) => void | Promise<void>
): void | Promise<void> {
  let index = 0;
  function next(): void | Promise<void> {
    while (index < items.length) {
      const current = index++;
      const pending = visit(items[current], current);
      if (pending) return pending.then(next);
    }
  }
  return next();
}

export interface ExecuteState {
  offset?: number;
  currentOutput: any;
  memory: Record<symbol, any>;
  outputStack?: Array<{
    valuesStack: any[];
    offset?: number;
    output: any;
    conditional?: ConditionalRegion;
    previousLength?: number;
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
  }
  return width;
}

function pushToStack(
  state: ExecuteState,
  output: any,
  conditional?: ConditionalRegion
) {
  (state.outputStack ??= []).push({
    output: state.currentOutput,
    values: state.values,
    offset: state.offset,
    valuesStack: state.valuesStack,
    conditional,
    previousLength: conditional ? output.length : undefined,
  });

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
  if (frame.conditional) {
    frame.conditional.length += frame.output.length - frame.previousLength!;
  }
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
      instruction.type === InstructionEnum.PushChildren ||
      instruction.type === InstructionEnum.PushConditional
    ) {
      depth++;
    }
    if (instruction.type === InstructionEnum.PopOutput) {
      depth--;
    }
  }

  return depth;
}
