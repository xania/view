import { Automaton } from './automaton';
import { UpdateCommand } from './commands/update';
import { reconcile, ReconcileOperation } from './core/reconcile';
import { concatOptimized, appendStateRead, children } from './json-automaton';
import { events } from './json-automaton';
import {
  InstructionEnum,
  IteratorMeta,
  Program,
  type Instruction,
} from './program';
import {
  ItemState,
  Lense,
  mapValue,
  resolveRootState,
  Scope,
  State,
  Value,
} from './state';
import {
  AutomatonConditionalTarget,
  AutomatonTarget,
  AutomatonTargetEnum,
  AutomatonTemplate,
  cloneTemplateItem,
  ConditionalOutput,
} from './target';

const EMPTY: readonly any[] = [];

export class Sandbox {
  pushItems(
    items: unknown[],
    iterState: ItemState<unknown>
  ): void | Promise<void> {
    const { currentTarget } = this.automaton;
    if (currentTarget.type !== AutomatonTargetEnum.Iterator) {
      throw Error('Cannot push item on non-iterator target');
    }

    const { patches } = currentTarget;
    const clonePatches = patches?.get(iterState);

    const appendItems = (start: number): void | Promise<void> => {
      for (let index = start; index < items.length; index++) {
        const item = items[index];
        const clone = currentTarget.template.map(cloneTemplateItem);
        const append = () => {
          currentTarget.regions.push({ key: item, length: clone.length });
          currentTarget.output.push(...clone);
        };

        if (clonePatches) {
          const result = this.execute(
            clonePatches,
            {
              currentOutput: clone,
              instructionIdx: 0,
              outputStack: [],
              values: { [iterState.key]: item },
              valuesStack: [],
              memory: {},
            },
            item
          );
          if (result instanceof Promise) {
            return result.then(() => {
              append();
              return appendItems(index + 1);
            });
          }
        }
        append();
      }
    };
    return appendItems(0);
  }
  pushIterator(list: Lense, item: ItemState) {
    const { targetStack, automaton } = this;
    const { currentTarget } = automaton;

    if (currentTarget.type !== AutomatonTargetEnum.Array) {
      throw Error('Cannot push iterator on non-array target');
    }

    targetStack.push(currentTarget);
    const template: any[] = [];
    const regions: IteratorMeta['regions'] = [];

    const iterator = {
      offset: currentTarget.output.length,
      regions,
    };

    currentTarget.iterators.push(iterator);

    automaton.currentTarget = {
      list: list,
      item: item,
      output: currentTarget.output,
      type: AutomatonTargetEnum.Iterator,
      offset: currentTarget.output.length,
      scope: currentTarget.scope.pushScope(),
      template: template,
      regions,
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

  constructor(
    public automaton: Automaton,
    public currentScope: Scope
  ) {}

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

    const program = this.automaton.appendValue(stateValue);
    if (program) {
      stateEvent.push(...program);
    }
  }

  resolveTraversal(): Program {
    const { currentTarget } = this.automaton;

    if (currentTarget.type === AutomatonTargetEnum.Array) {
      const { output } = currentTarget;
      const nodeIndex = output.length;

      return [
        {
          type: InstructionEnum.UpdateArray,
          index: nodeIndex,
        },
      ];
    } else if (currentTarget.type === AutomatonTargetEnum.Object) {
      const { prop } = currentTarget;
      if (prop) {
        return [
          {
            type: InstructionEnum.UpdateObject,
            property: prop,
          },
        ];
      } else {
        throw Error('Object target prop is not set');
      }
    } else {
      throw Error('Not supported target type');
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
  private executeStates: Record<symbol, ExecuteState> = {};

  attachEvent(eventName: string, handler: Function): void {
    const { currentTarget } = this.automaton;
    const { type } = currentTarget;

    if (type === AutomatonTargetEnum.Object) {
      const { output, prop } = currentTarget;

      if (prop) {
        throw Error('Cannot add event while a property is selected');
      }

      output[events] ??= {};
      output[events][eventName] = handler;
    } else {
      debugger;
    }
  }

  // pushTemplate() {
  //   const { currentTarget } = this.automaton;
  //   const nextTarget: AutomatonTarget = {
  //     output: [],
  //     scope: currentTarget.scope.pushScope(),
  //     traversal: [],
  //     type: AutomatonTargetEnum.Array,
  //   };

  //   this.pushTarget(nextTarget);
  //   return true;
  // }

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

  popTemplate(): AutomatonTemplate {
    const { currentTarget } = this.automaton;

    if (currentTarget.type !== AutomatonTargetEnum.Array) {
      throw new Error('');
    }

    const tpl = new AutomatonTemplate(currentTarget.scope, 0);
    tpl.init = currentTarget.init;
    tpl.items = currentTarget.output;
    tpl.patches = currentTarget.patches;

    this.popTarget();

    return tpl;
  }

  popTarget(): void {
    if (this.targetStack.length === 0) {
      throw Error('cannot pop out root');
    }

    const { currentTarget } = this.automaton;
    const { patches, init } = currentTarget;
    const parentTarget = this.targetStack.pop()!;

    if (init) {
      const parentInit = (parentTarget.init ??= []);
      parentInit.push(...currentTarget.traversal, ...init);

      let depth = getDepth(currentTarget.traversal);
      while (depth--) {
        parentInit.push({ type: InstructionEnum.PopOutput });
      }
    }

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

      const listPatchProgram = parentPatches.get(listRootState)!;
      listPatchProgram.push(
        ...currentTarget.traversal,
        {
          type: InstructionEnum.Reconcile,
          regions: currentTarget.regions,
          source: currentTarget.list.key,
          break: (itemPatchProgram?.length ?? 0) + 1,
          key: Symbol('reconcile-key'),
          template: currentTarget.template,
          itemKey: itemState.key,
        },
        ...itemPatchProgram,
        {
          type: InstructionEnum.Jump,
          steps: -(itemPatchProgram?.length ?? 0) - 2,
        }
      );
    }

    if (patches) {
      for (const [state, updates] of patches) {
        const parentPatches = (parentTarget.patches ??= new Map());

        if (state.scope.level > currentTarget.scope.level) {
        } else {
          if (currentTarget.type === AutomatonTargetEnum.Iterator) {
            const program: Instruction[] = [
              ...currentTarget.traversal,
              {
                type: InstructionEnum.Iterate,
                regions: currentTarget.regions,
                offset: currentTarget.offset,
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

  // registerReconciler<T>(
  //   list: Lense<T[]>,
  //   tpl: AutomatonTemplate,
  //   item?: ItemState<T>
  // ) {
  //   const { currentTarget } = this.automaton;

  //   const offset = tpl.offset;
  //   tpl.itemKey ??= item?.key;

  //   currentTarget.patches ??= new Map();

  //   const listRoot = resolveRootState(list);

  //   if (tpl.patches) {
  //     if (!item || !tpl.patches.has(item)) {
  //       const program = appendStateRead(list, []);
  //       program.push(
  //         {
  //           type: InstructionEnum.PushArrayFragment,
  //           offset,
  //         },
  //         {
  //           type: InstructionEnum.Reconcile,
  //           tpl,
  //           key: Symbol(),
  //           break: 2 + (currentTarget.init?.length ?? 0),
  //         }
  //       );

  //       if (currentTarget.init && currentTarget.init.length > 0) {
  //         program.push(...currentTarget.init);
  //       }

  //       program.push(
  //         { type: InstructionEnum.PopOutput },
  //         {
  //           type: InstructionEnum.Jump,
  //           steps: -3 - (currentTarget.init?.length ?? 0),
  //         }
  //       );

  //       appendOrSetProgram(currentTarget, listRoot, program);
  //     }

  //     for (const [state, stateProgram] of tpl.patches) {
  //       if (state === item) {
  //         const itemProgram = stateProgram;

  //         const program = appendStateRead(list, []);
  //         program.push(
  //           {
  //             type: InstructionEnum.PushArrayFragment,
  //             offset,
  //           },
  //           {
  //             type: InstructionEnum.Reconcile,
  //             tpl,
  //             key: Symbol(),
  //             break: 2 + itemProgram.length,
  //           }
  //         );

  //         program.push(
  //           ...itemProgram,
  //           { type: InstructionEnum.PopOutput },
  //           {
  //             type: InstructionEnum.Jump,
  //             steps: -itemProgram.length - 3,
  //           }
  //         );

  //         appendOrSetProgram(currentTarget, listRoot, program);
  //       } else {
  //         currentTarget.patches ??= new Map();

  //         let parentProgram = currentTarget.patches.get(state);

  //         if (!parentProgram) {
  //           parentProgram = [];
  //           currentTarget.patches.set(state, parentProgram);
  //         }

  //         const itemProgram = concatOptimized([], stateProgram);

  //         parentProgram.push({
  //           type: InstructionEnum.Enumerate,
  //           tpl,
  //           key: Symbol(),
  //           break: itemProgram.length + 1,
  //           fragmentIdx: -1,
  //         });

  //         parentProgram.push(...itemProgram, {
  //           type: InstructionEnum.Jump,
  //           steps: -itemProgram.length - 2,
  //         });
  //       }
  //     }
  //   }
  // }

  update<T>(state: State<T>, newValue: Value<T>) {
    const { rootValues } = this;
    const oldValue = rootValues[state.key];
    const patches = this.automaton.currentTarget.patches;

    if (!patches) return;
    const program = patches.get(state);
    if (!program) return;

    if (oldValue === newValue) {
      return;
    }

    const execState = this.createExecuteState(rootValues);
    this.executeStates[state.key] = execState;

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

  private createExecuteState(
    values: Record<symbol, any>,
    instructionIdx?: number
  ): ExecuteState {
    const { currentTarget } = this.automaton;
    return {
      currentOutput: currentTarget.output,
      instructionIdx,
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
          const sourceValue = execValue(exec, instruction.sourceKey);
          currentValue = instruction.func(sourceValue);
          exec.values[instruction.targetKey] = currentValue;
          break;
        case InstructionEnum.SetText:
          instruction.node.nodeValue = currentValue;
          break;
        case InstructionEnum.Clone:
          instruction.template.clone();
          break;
        case InstructionEnum.UpdateArray:
          const { index } = instruction;
          if (exec.currentOutput instanceof Array) {
            exec.currentOutput[index + (exec.offset ?? 0)] = currentValue;
          } else if (exec.currentOutput instanceof ArrayFragment) {
            const idx = exec.currentOutput.offset + instruction.index;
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
        case InstructionEnum.UpdateChild:
          const { index: childIdx } = instruction;
          const childrenList = exec.currentOutput[children];
          childrenList[childIdx] = currentValue;
          break;
        case InstructionEnum.Jump:
          instructionIdx += instruction.steps;
          break;
        case InstructionEnum.IfVisible:
          if (!instruction.node.visible) {
            instructionIdx += instruction.steps;
          }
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

        case InstructionEnum.PushOutput:
          pushToStack(exec, instruction.output);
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

        case InstructionEnum.PushChild:
          if (exec.currentOutput instanceof ArrayFragment) {
            const idx = exec.currentOutput.offset + instruction.index;
            pushToStack(exec, exec.currentOutput.output[idx]);
          } else {
            pushToStack(exec, exec.currentOutput[children][instruction.index]);
          }
          break;

        case InstructionEnum.PushArrayFragment:
          if (exec.currentOutput instanceof Array) {
            pushToStack(
              exec,
              new ArrayFragment(exec.currentOutput, instruction.offset)
            );
          } else if (exec.currentOutput instanceof ArrayFragment) {
            pushToStack(
              exec,
              new ArrayFragment(
                exec.currentOutput.output,
                exec.currentOutput.offset + instruction.offset
              )
            );
          } else {
            const childrenList: any[] = exec.currentOutput[children];
            pushToStack(
              exec,
              new ArrayFragment(childrenList, instruction.offset)
            );
          }
          break;

        case InstructionEnum.MoveToIterator:
          const { iterator, iterators } = instruction;

          let iterOffset = iterator.offset;
          for (const iter of iterators) {
            if (iter === iterator) {
              break;
            } else {
              for (const region of iter.regions) {
                iterOffset += region.length;
              }
            }
          }

          exec.offset = iterOffset;
          break;

        case InstructionEnum.Iterate:
          let { regions, offset, key: regionKey } = instruction;

          const previousRegionIdx: number | undefined = exec.memory[regionKey];
          if (previousRegionIdx === undefined) {
            // init
            exec.memory[regionKey] = 0;
            exec.offset = offset;
            exec.valuesStack.push(exec.values);
            exec.values = regions[0];
          } else if (previousRegionIdx + 1 < regions.length) {
            // next
            const previousRegion = regions[previousRegionIdx];
            // increment for next iteration
            exec.memory[regionKey] = previousRegionIdx + 1;
            exec.offset += previousRegion.length;
            exec.values = regions[previousRegionIdx + 1];
          } else {
            // exit
            const previousRegion = regions[previousRegionIdx];
            exec.memory[regionKey] = undefined; // probably not needed, memory is entirely typically used once during lifetime of the execute
            exec.offset += previousRegion.length;
            exec.values = exec.valuesStack.pop();

            instructionIdx += instruction.break;
          }

          break;

        case InstructionEnum.Enumerate:
          {
            const { regions, items, offset, itemKey } = instruction.tpl;

            if (instruction.fragmentIdx < 0) {
              // init
              exec.valuesStack.push(exec.values);
              instruction.fragmentIdx = 0;

              if (exec.currentOutput instanceof Array) {
                instruction.fragment = new ArrayFragment(
                  exec.currentOutput,
                  offset
                );
              } else if (exec.currentOutput instanceof ArrayFragment) {
                instruction.fragment = new ArrayFragment(
                  exec.currentOutput.output,
                  exec.currentOutput.offset + offset
                );
              } else {
                instruction.fragment = new ArrayFragment(
                  exec.currentOutput[children],
                  offset
                );
              }
              pushToStack(exec, instruction.fragment);
            } else {
              instruction.fragmentIdx++;
              instruction.fragment!.offset += items.length;
            }

            const { fragmentIdx } = instruction;

            if (fragmentIdx >= regions.length) {
              // finalize
              instructionIdx += instruction.break;
              exec.values = exec.valuesStack.pop();
              instruction.fragmentIdx = -1;
              popFromStack(exec);
            } else {
              exec.values = regions[fragmentIdx];

              if (itemKey) {
                exec.values[itemKey] = items[fragmentIdx];
              }
            }
          }
          break;

        case InstructionEnum.Reconcile:
          const { key: reconcileKey, regions: reconcileRegions } = instruction;

          const { currentTarget } = this.automaton;
          if (currentTarget.type !== AutomatonTargetEnum.Array) {
            throw Error(
              ' Reconcile instruction can only be executed on an array target'
            );
          }

          const operations: Generator<ReconcileOperation, void> = (memory[
            reconcileKey
          ] ??= (() => {
            exec.valuesStack.push(exec.values);
            return reconcile(currentValue, reconcileRegions, {
              length: instruction.template.length,
              offset: exec.offset ?? 0,
              itemKey: instruction.itemKey,
            });
          })());

          while (true) {
            const next = operations.next();
            if (next.done) {
              memory[reconcileKey] = null;
              instructionIdx += instruction.break;
              exec.values = exec.valuesStack.pop();
              break;
            }

            if (next.value.type === 'insert') {
              const { value, index, offset: insertOffset } = next.value;
              const clone = instruction.template.map(cloneTemplateItem);
              const region = reconcileRegions[index];

              exec.currentOutput.splice(insertOffset, 0, ...clone);
              exec.offset = insertOffset;
              exec.values = region;

              break;
            } else if (next.value.type === 'update') {
              const { value, index, offset: updateOffset } = next.value;
              const region = reconcileRegions[index];
              region.key = value;
              exec.offset = updateOffset;
              exec.values = region;

              break;
            } else if (next.value.type === 'remove') {
              const { offset: removeOffset, length: regionLength } = next.value;
              exec.currentOutput.splice(removeOffset, regionLength);
            } else if (next.value.type === 'move') {
              const { from, to, fromOffset, toOffset } = next.value;

              const region = reconcileRegions[to];

              const items = exec.currentOutput.splice(
                fromOffset,
                region.length
              );

              exec.currentOutput.splice(toOffset, 0, ...items);
            }
          }

          break;

        // const { tpl, key } = instruction;

        // if (!memory) {
        //   exec.memory = memory = {};
        // }

        // let operations: Generator<ReconcileOperation, void> = memory[key];

        // if (!operations) {
        //   operations = reconcile(currentValue, tpl);
        //   memory[key] = operations;
        // }

        // while (true) {
        //   var next = operations.next();

        //   if (next.done) {
        //     delete memory[key];
        //     popFromStack(exec);
        //     instructionIdx += instruction.break;
        //     break;
        //   }

        //   if (next.value.type === 'insert') {
        //     const { value, index } = next.value;

        //     const clone = tpl.items.map(cloneTemplateItem);
        //     const region = tpl.createRegion(value);
        //     tpl.regions.splice(index, 0, region);

        //     insertRegionOutput(exec.currentOutput, tpl, index, clone);
        //     pushRegionOutput(exec, tpl, index);
        //     exec.values = region;
        //     break;
        //   }

        //   if (next.value.type === 'update') {
        //     const { value, index } = next.value;

        //     const region = tpl.regions[index];
        //     region.key = value;

        //     if (tpl.itemKey) {
        //       region[tpl.itemKey] = value;
        //     }

        //     pushRegionOutput(exec, tpl, index);
        //     exec.values = region;
        //     break;
        //   }

        //   if (next.value.type === 'remove') {
        //     removeRegionOutput(exec.currentOutput, tpl, next.value.index);
        //     continue;
        //   }

        //   if (next.value.type === 'move') {
        //     moveRegionOutput(
        //       exec.currentOutput,
        //       tpl,
        //       next.value.from,
        //       next.value.to
        //     );
        //     continue;
        //   }
        // }
        case InstructionEnum.AttachEvent:
          exec.currentOutput[events] = exec.currentOutput[events] || {};
          exec.currentOutput[events][instruction.event.name] =
            instruction.event;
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

    // exec.instructionIdx = program.length;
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

function getRegionSize(tpl: AutomatonTemplate) {
  return tpl.items.length;
}

function getRegionOffset(
  output: any[] | ArrayFragment,
  tpl: AutomatonTemplate,
  index: number
) {
  const regionSize = getRegionSize(tpl);
  if (output instanceof ArrayFragment) {
    return output.offset + index * regionSize;
  }
  return tpl.offset + index * regionSize;
}

function getRegionArray(output: any[] | ArrayFragment) {
  return output instanceof ArrayFragment ? output.output : output;
}

function pushRegionOutput(
  state: ExecuteState,
  tpl: AutomatonTemplate,
  index: number
) {
  const currentOutput = state.currentOutput;
  if (
    !(currentOutput instanceof Array) &&
    !(currentOutput instanceof ArrayFragment)
  ) {
    throw Error('Failed to select region output: not supported output');
  }

  pushToStack(
    state,
    new ArrayFragment(
      getRegionArray(currentOutput),
      getRegionOffset(currentOutput, tpl, index)
    )
  );
}

function insertRegionOutput(
  output: any[] | ArrayFragment,
  tpl: AutomatonTemplate,
  index: number,
  clone: any[]
) {
  const target = getRegionArray(output);
  const offset = getRegionOffset(output, tpl, index);
  target.splice(offset, 0, ...clone);
}

function removeRegionOutput(
  output: any[] | ArrayFragment,
  tpl: AutomatonTemplate,
  index: number
) {
  const target = getRegionArray(output);
  const offset = getRegionOffset(output, tpl, index);
  target.splice(offset, getRegionSize(tpl));
}

function moveRegionOutput(
  output: any[] | ArrayFragment,
  tpl: AutomatonTemplate,
  from: number,
  to: number
) {
  if (from === to) {
    return;
  }

  const target = getRegionArray(output);
  const regionSize = getRegionSize(tpl);
  const fromOffset = getRegionOffset(output, tpl, from);
  let toOffset = getRegionOffset(output, tpl, to);
  const moved = target.splice(fromOffset, regionSize);

  if (from < to) {
    toOffset -= regionSize;
  }

  target.splice(toOffset, 0, ...moved);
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
      instruction.type === InstructionEnum.PushChild ||
      instruction.type === InstructionEnum.PushIndex ||
      instruction.type === InstructionEnum.PushProperty ||
      instruction.type === InstructionEnum.PushOutput ||
      instruction.type === InstructionEnum.PushChildren ||
      instruction.type === InstructionEnum.PushArrayFragment ||
      instruction.type === InstructionEnum.PushChildrenFragment
    ) {
      depth++;
    }
    if (instruction.type === InstructionEnum.PopOutput) {
      depth--;
    }
  }

  return depth;
}

function appendOrSetProgram(
  target: AutomatonTarget,
  state: State,
  program: Instruction[]
) {
  target.patches ??= new Map();
  const existingProgram = target.patches.get(state);
  if (existingProgram) {
    existingProgram.push(...program);
  } else {
    target.patches.set(state, program);
  }
}
