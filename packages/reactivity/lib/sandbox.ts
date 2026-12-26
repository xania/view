import { Advancements, createPatch, type Patch } from './advancements';
import { Automaton } from './automaton';
import { UpdateCommand } from './commands/update';
import { reconcile } from './core/reconcile';
import { appendStateRead, children, events } from './json-automaton';
import {
  InstructionEnum,
  type IteratorRegion,
  type ItemFrame,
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
  type AutomatonArrayTarget,
  type AutomatonIteratorTarget,
  AutomatonTarget,
  AutomatonTargetEnum,
  cloneTemplateItem,
} from './target';

type Destination = State | Patch;

function* childPatches(
  target: AutomatonTarget
): Generator<[Destination, Patch]> {
  if (target.patches) yield* target.patches;
  if (target.initializerParts) yield* target.initializerParts;
}

function getPatch<K>(patches: Map<K, Patch>, key: K) {
  let patch = patches.get(key);
  if (!patch) {
    patch = createPatch();
    patches.set(key, patch);
  }
  return patch;
}

type ArrayTarget = AutomatonArrayTarget | AutomatonIteratorTarget;

interface ConditionalRegion {
  length: number;
  hidden?: any[];
}

export class Sandbox {
  private readonly rootValues: Record<symbol, any>;

  constructor(public automaton: Automaton) {
    this.rootValues = automaton.currentTarget.values;
  }

  private destinations(source: State): Destination[] {
    const destinations: Destination[] = [source];
    if (!(source instanceof ItemState)) return destinations;

    for (let i = 0; i <= this.targetStack.length; i++) {
      const target = this.targetStack[i] ?? this.automaton.currentTarget;
      if (target.type !== AutomatonTargetEnum.Iterator) continue;
      // A list source already refreshes every item after reconciliation.
      if (
        target.listState === source ||
        source.scope.level > target.scope.level
      )
        continue;
      // The final initializer is the ordinary local item patch.
      const end = Math.min(source.scope.level, target.initializers.length - 1);
      for (let level = 0; level < end; level++) {
        destinations.push(target.initializers[level]);
      }
    }
    return destinations;
  }

  private targetPatch(target: AutomatonTarget, destination: Destination) {
    if ('program' in destination) {
      if (
        target.type === AutomatonTargetEnum.Iterator &&
        target.initializers.includes(destination)
      )
        return destination;
      return getPatch((target.initializerParts ??= new Map()), destination);
    }
    if (
      target.type === AutomatonTargetEnum.Iterator &&
      destination === target.item
    )
      return target.initializers[target.initializers.length - 1];
    return getPatch((target.patches ??= new Map()), destination);
  }

  private patch(target: AutomatonTarget, destination: Destination) {
    const patch = this.targetPatch(target, destination);
    if (target.type !== AutomatonTargetEnum.Object)
      target.advancements.prepare(patch);
    return patch.program;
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

      const listRegion: IteratorRegion = parentTarget.values[regionsKey];

      const itemProgram =
        prevTarget.initializers[parentTarget.scope.level].program;
      const iterator = items[Symbol.iterator]();

      const appendClone = (clone: any[], region: ItemFrame) => {
        listRegion.length += region.length;
        listRegion.items.push(region);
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
          const region: ItemFrame = {
            key: item,
            [itemState.key]: item,
            length: template.length,
          };

          copyTemplateRegions(region, prevValues);

          const clone = template.map(cloneTemplateItem);

          const exec: ExecuteState = {
            currentOutput: clone,
            templateLevel: parentTarget.scope.level,
            memory: {},
            values: region,
            valuesStack: valuesStack,
            outputStack: [],
            offset: 0,
          };

          const res = this.executeItem(itemProgram, exec, region);
          if (res instanceof Promise) {
            return res.then(() => {
              appendClone(clone, region);
              return processItems();
            });
          }

          appendClone(clone, region);
        }
      };

      return processItems();
    }
  }

  public targetStack: AutomatonTarget[] = [];

  private arrayTarget(): ArrayTarget {
    const { currentTarget } = this.automaton;
    if (
      currentTarget.type !== AutomatonTargetEnum.Array &&
      currentTarget.type !== AutomatonTargetEnum.Iterator
    ) {
      throw Error('A dynamic region requires an array or iterator target');
    }

    return currentTarget;
  }

  pushIterator(list: Lense, item: ItemState) {
    const parent = this.arrayTarget();
    const regionsKey = Symbol('regions');
    parent.values[regionsKey] = { length: 0, items: [] };
    this.pushTarget({
      type: AutomatonTargetEnum.Iterator,
      list,
      listState: resolveRootState(list),
      initializers: Array.from({ length: parent.scope.level + 1 }, createPatch),
      item,
      scope: item.scope,
      template: [],
      advancements: new Advancements(),
      regionsKey,
      values: {},
      traversal: [],
    });
  }

  pushConditional(visible: Lense<boolean>, initial: boolean | undefined) {
    const parent = this.arrayTarget();
    const regionsKey = Symbol('regions');
    const region: ConditionalRegion = { length: 0 };
    parent.values[regionsKey] = region;

    // Visible bodies stream into the parent. Hidden ones receive the same
    // instructions against a detached array until they become visible.
    const parentOutput =
      parent.type === AutomatonTargetEnum.Iterator
        ? parent.template
        : parent.output;
    const output = initial ? parentOutput : (region.hidden = []);
    const start = output.length;
    const sources = this.destinations(resolveRootState(visible));
    const body: AutomatonArrayTarget = {
      type: AutomatonTargetEnum.Array,
      scope: parent.scope,
      values: parent.values,
      advancements: new Advancements(),
      output,
      traversal: [],
    };
    for (const source of sources) this.targetPatch(body, source);
    this.pushTarget(body);
    return () => {
      if (initial) region.length = output.length - start;
      this.restoreParent();
      for (const [destination, { program: updates }] of childPatches(body)) {
        const program = this.patch(parent, destination);
        const setVisibility = sources.includes(destination);
        if (setVisibility) appendStateRead(visible, program);
        if (!updates.length) {
          program.push({ type: InstructionEnum.SetVisibility, regionsKey });
        } else {
          program.push(
            {
              type: InstructionEnum.PushConditional,
              regionsKey,
              setVisibility,
            },
            ...updates,
            { type: InstructionEnum.PopOutput }
          );
        }
      }
      parent.advancements.advanceRegion(regionsKey);
    };
  }

  pushTarget(nextTarget: AutomatonTarget) {
    this.targetStack.push(this.automaton.currentTarget);
    this.automaton.currentTarget = nextTarget;
  }

  appendValue<T>(lense: Lense<T>, stateValue?: T) {
    const target = this.automaton.currentTarget;
    const program = this.automaton.appendValue(stateValue);
    if (program) {
      const binding = appendStateRead(lense, []);
      for (const destination of this.destinations(resolveRootState(lense))) {
        this.patch(target, destination).push(...binding, ...program);
      }
    }
    if (target.type !== AutomatonTargetEnum.Object)
      target.advancements.advance();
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

  private restoreParent() {
    const parent = this.targetStack.pop();
    if (!parent) throw Error('cannot pop out root');
    this.automaton.currentTarget = parent;
    return parent;
  }

  popTarget(): void {
    const { currentTarget } = this.automaton;
    const parent = this.restoreParent();
    const { traversal } = currentTarget;
    if (currentTarget.type === AutomatonTargetEnum.Iterator) {
      const { item, list, listState, regionsKey, template, values } =
        currentTarget;
      // All item programs must finish at the end, even for static items.
      const initializers = currentTarget.initializers.map((patch) => {
        currentTarget.advancements.flush(patch);
        return patch.program;
      });
      const loopBody = initializers[parent.scope.level];
      for (const [, patch] of childPatches(currentTarget))
        currentTarget.advancements.flush(patch);

      const sources = this.destinations(listState);
      for (const source of sources) {
        const program = this.patch(parent, source);
        const refresh = (
          'program' in source
            ? currentTarget.initializerParts?.get(source)
            : currentTarget.patches?.get(source)
        )?.program;
        appendStateRead(list, program);
        program.push({
          type: InstructionEnum.Reconcile,
          regionsKey,
          source: list.key,
          key: Symbol('reconcile-key'),
          template,
          itemKey: item.key,
          loopBody,
          initializers,
          values: { ...values },
          refresh,
        });
        if (refresh && source instanceof State) {
          appendTemplateUpdate(program, currentTarget, refresh);
        }
      }

      for (const [destination, { program: updates }] of childPatches(
        currentTarget
      )) {
        if (sources.includes(destination)) continue;
        const outer = this.patch(parent, destination);
        if (destination instanceof State)
          appendTemplateUpdate(outer, currentTarget, updates);
        outer.push({
          type: InstructionEnum.Iterate,
          regionsKey,
          key: Symbol('cursor-key'),
          loopBody: updates,
        });
      }
      this.arrayTarget().advancements.advanceRegion(regionsKey);
    } else {
      for (const [destination, { program: updates }] of childPatches(
        currentTarget
      )) {
        const program = this.patch(parent, destination);
        program.push(...traversal, ...updates);
        for (let depth = getDepth(traversal); depth > 0; depth--) {
          program.push({ type: InstructionEnum.PopOutput });
        }
      }
      if (parent.type !== AutomatonTargetEnum.Object)
        parent.advancements.advance();
    }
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
    const program = patches.get(state)?.program;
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
      templateLevel: 0,
      currentOutput:
        currentTarget.type === AutomatonTargetEnum.Iterator
          ? currentTarget.template
          : currentTarget.output,
      outputStack: [],
      offset: 0,
      values,
      valuesStack: [],
      memory: {},
    };
  }

  private executeItem(program: Program, exec: ExecuteState, region: ItemFrame) {
    const start = exec.offset;
    exec.values = region;
    const pending = this.execute(program, exec, region.key);
    const finish = () => {
      region.length = exec.offset - start;
    };
    if (pending) return pending.then(finish);
    finish();
  }

  private iterate(exec: ExecuteState, iterator: IteratorRegion, body: Program) {
    const start = exec.offset;
    exec.valuesStack.push(exec.values);
    const pending = runSequentially(iterator.items, (region) =>
      this.executeItem(body, exec, region)
    );
    const finish = () => {
      iterator.length = exec.offset - start;
      exec.values = exec.valuesStack.pop();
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
          const frame = valueFrame(exec, instruction.key);
          currentValue = frame?.[instruction.key];
          if (currentValue === undefined) currentValue = instruction.initial;
          break;
        case InstructionEnum.MapState:
          currentValue = instruction.func(currentValue);
          exec.values[instruction.targetKey] = currentValue;
          break;
        case InstructionEnum.Advance:
          exec.offset += instruction.count;
          break;
        case InstructionEnum.AdvanceRegion:
          exec.offset += exec.values[instruction.regionsKey].length;
          break;
        case InstructionEnum.UpdateArray:
          if (!Array.isArray(exec.currentOutput)) throw Error('not an array');
          exec.currentOutput[exec.offset++] = currentValue;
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
          exec.templateLevel = instruction.templateLevel;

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
          pushToStack(exec, exec.currentOutput[exec.offset++]);
          break;

        case InstructionEnum.PushConditional:
        case InstructionEnum.SetVisibility: {
          const region: ConditionalRegion = exec.values[instruction.regionsKey];
          const offset = exec.offset;
          if (
            type === InstructionEnum.SetVisibility ||
            instruction.setVisibility
          ) {
            if (currentValue && region.hidden) {
              exec.currentOutput.splice(offset, 0, ...region.hidden);
              region.length = region.hidden.length;
              region.hidden = undefined;
            } else if (!currentValue && !region.hidden) {
              region.hidden = exec.currentOutput.splice(offset, region.length);
              region.length = 0;
            }
          }
          if (type === InstructionEnum.SetVisibility) {
            exec.offset += region.length;
          } else if (region.hidden) {
            pushToStack(exec, region.hidden);
          } else {
            pushToStack(exec, exec.currentOutput, region);
            exec.offset = offset;
          }
          break;
        }

        case InstructionEnum.Iterate: {
          const pending = this.iterate(
            exec,
            exec.values[instruction.regionsKey],
            instruction.loopBody
          );
          if (pending)
            return pending.then(() =>
              this.execute(program, exec, currentValue, instructionIdx + 1)
            );
          break;
        }

        case InstructionEnum.Reconcile: {
          const iterator: IteratorRegion = exec.values[instruction.regionsKey];
          const regions = iterator.items;
          const start = exec.offset;
          const operations = reconcile(currentValue ?? [], regions, {
            length: instruction.template.length,
            offset: start,
            itemKey: instruction.itemKey,
          });
          exec.valuesStack.push(exec.values);
          // Reconcile plans offsets before nested patches change item widths.
          let shift = 0;
          const pending = runSequentially(operations, (operation) => {
            if (operation.type === 'remove') {
              exec.currentOutput.splice(
                operation.offset + shift,
                operation.length
              );
              iterator.length -= operation.length;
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
              iterator.length += clone.length;
            }
            const before = region.length;
            const body =
              operation.type === 'insert'
                ? instruction.initializers[exec.templateLevel]
                : instruction.loopBody;
            const result = this.executeItem(body, exec, region);
            const adjust = () => {
              const delta = region.length - before;
              iterator.length += delta;
              shift += delta;
            };
            if (result) return result.then(adjust);
            adjust();
          });
          const finish = () => {
            exec.values = exec.valuesStack.pop();
            if (instruction.refresh) {
              exec.offset = start;
              return this.iterate(exec, iterator, instruction.refresh);
            }
            exec.offset = start + iterator.length;
          };
          const done = pending ? pending.then(finish) : finish();
          if (done)
            return done.then(() =>
              this.execute(program, exec, currentValue, instructionIdx + 1)
            );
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

function appendTemplateUpdate(
  program: Program,
  target: AutomatonIteratorTarget,
  updates: Program
) {
  program.push(
    {
      type: InstructionEnum.PushOutput,
      output: target.template,
      values: target.values,
      templateLevel: target.scope.level,
    },
    ...updates,
    { type: InstructionEnum.PopOutput }
  );
}

function copyTemplateRegions(region: ItemFrame, values: Record<symbol, any>) {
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
  templateLevel: number;
  offset: number;
  currentOutput: any;
  memory: Record<symbol, any>;
  outputStack?: Array<{
    templateLevel: number;
    valuesStack: any[];
    offset: number;
    output: any;
    conditional?: { region: ConditionalRegion; previousLength: number };
    values: Record<symbol, any>;
  }>;
  values: Record<symbol | number, any>;
  valuesStack: any[];
}

function pushToStack(
  state: ExecuteState,
  output: any,
  conditional?: ConditionalRegion
) {
  (state.outputStack ??= []).push({
    templateLevel: state.templateLevel,
    output: state.currentOutput,
    values: state.values,
    offset: state.offset,
    valuesStack: state.valuesStack,
    conditional: conditional && {
      region: conditional,
      previousLength: output.length,
    },
  });

  state.offset = 0;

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
  state.templateLevel = frame.templateLevel;
  state.currentOutput = frame.output;
  state.values = frame.values;
  state.offset = frame.offset;
  if (frame.conditional) {
    // A body patch may stop early. Consume the entire visible region.
    const { region, previousLength } = frame.conditional;
    region.length += frame.output.length - previousLength;
    state.offset += region.length;
  }
  state.valuesStack = frame.valuesStack;
}

export class ArrayFragment {
  constructor(
    public output: any[],
    public offset: number
  ) {}
}

function valueFrame(exec: ExecuteState, key: symbol) {
  if (key in exec.values) return exec.values;
  for (let i = exec.valuesStack.length - 1; i >= 0; i--) {
    if (key in exec.valuesStack[i]) return exec.valuesStack[i];
  }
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
