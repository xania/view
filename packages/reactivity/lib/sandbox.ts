import type { Patch } from './advancements';
import { events, type Automaton, type Cursor } from './automaton';
import { UpdateCommand, type UpdateValue } from './commands/update';
import { reconcile } from './core/reconcile';
import {
  InstructionEnum,
  type IteratorRegion,
  type ItemFrame,
  type Program,
  type ItemPlan,
} from './program';
import { Lense, mapValue, PropState, State } from './state';

export class ConditionalRegion<F> {
  length = 0;
  hidden?: F;
}
export class ListRegion implements IteratorRegion {
  length = 0;
  items: ItemFrame[] = [];
}
type Values = Record<symbol, any>;
export class Sandbox<F = unknown> {
  readonly rootValues: Values = {};
  readonly patches = new Map<Lense, Patch<F>>();
  constructor(readonly automaton: Automaton<F>) {}

  initializeItems(
    items: any[],
    plan: ItemPlan<F>,
    parent: Values,
    level: number
  ) {
    const { itemKey, regionsKey } = plan;
    const list: IteratorRegion = parent[regionsKey];
    return runSequentially(items, (item) => {
      const region: ItemFrame = { key: item, [itemKey]: item, length: 0 };
      return this.initializeClone(plan, region, [parent], level, (clone) => {
        region.length = this.automaton.appendFragment(clone);
        list.length += region.length;
        list.items.push(region);
      });
    });
  }

  private initializeClone(
    plan: ItemPlan<F>,
    region: ItemFrame,
    parents: Values[],
    level: number,
    commit: (clone: F) => void
  ) {
    this.copyRegions(region, plan.values);
    const clone = this.automaton.clone(plan.template);
    const exec: ExecuteState<F> = {
      cursor: this.automaton.createCursor(clone),
      templateLevel: level,
      values: region,
      valuesStack: parents,
      outputStack: [],
    };
    const pending = this.execute(plan.initializers[level], exec, region.key);
    if (pending) return pending.then(() => commit(clone));
    commit(clone);
  }

  // Only region metadata belongs to a clone. Item keys retain their identity.
  private copyRegions(target: Values, source: Values) {
    for (const key of Object.getOwnPropertySymbols(source)) {
      const value = source[key];
      if (value instanceof ConditionalRegion) {
        const copy = new ConditionalRegion<F>();
        copy.length = value.length;
        if (value.hidden !== undefined)
          copy.hidden = this.automaton.clone(value.hidden);
        target[key] = copy;
      } else if (value instanceof ListRegion) {
        const copy = new ListRegion();
        copy.length = value.length;
        copy.items = value.items.map((item) => {
          const child = { ...item };
          this.copyRegions(child, item);
          return child;
        });
        target[key] = copy;
      } else target[key] = value;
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

  process = (command?: UpdateCommand<any, any>): Promise<void> | void => {
    if (command instanceof Promise) {
      return command.then(this.process);
    }

    if (!(command instanceof UpdateCommand)) {
      return;
    }

    const updater = command.value;
    if (!(updater instanceof Function))
      return this.update(command.state, updater);
    const current = this.read(command.state);
    // A property's declared value may be null or undefined. Unlike a
    // whole-state map, an update command must pass it to the callback.
    const newValue =
      command.state instanceof PropState
        ? current instanceof Promise
          ? current.then(updater)
          : updater(current)
        : mapValue(current, updater);
    return this.update(command.state, newValue);
  };

  private read(state: Lense): any {
    if (state instanceof PropState)
      return mapValue<any, any>(
        this.read(state.parent),
        (obj) => obj[state.property]
      );
    const value = this.rootValues[state.key];
    return value === undefined ? state.initial : value;
  }

  update<T, S extends Lense<T, true> = State<T>>(
    state: Lense<T, true> & S,
    newValue: UpdateValue<NoInfer<T>, S>,
    initialize: boolean = false
  ): void | Promise<void> {
    if (newValue instanceof Promise)
      return newValue.then((value) => this.write(state, value, initialize));
    return this.write(state, newValue, initialize);
  }

  private write(
    state: Lense,
    value: any,
    initialize: boolean
  ): void | Promise<void> {
    const path: PropState<any, any>[] = [];
    let root = state;
    while (root instanceof PropState) {
      path.push(root);
      root = root.parent;
    }

    const structuralChanges = new Set<Lense>();
    if (path.length) {
      let current = this.read(root);
      if (current instanceof Promise)
        return current.then((resolved) => {
          // A newer write might have replaced the root while awaiting its
          // initial value. Re-read rather than overwrite that newer value.
          if (this.read(root) === current) {
            if (resolved == null)
              throw Error('Cannot write a property of an absent root');
            this.rootValues[root.key] = resolved;
          }
          return this.write(state, value, initialize);
        });

      // Copy only the selected path. Initial objects can be shared by sandboxes.
      const parents = [];
      for (let i = path.length - 1; i >= 0; i--) {
        parents.push(current);
        if (current == null)
          throw Error('Cannot write a property of an absent parent');
        current = current[path[i].property];
      }
      if (!initialize && current === value) return;
      for (const lens of path) {
        const parent = parents.pop();
        const copy = Array.isArray(parent)
          ? Object.assign(parent.slice(), parent)
          : { ...parent };
        copy[lens.property] = value;
        // JavaScript array writes can also change length or remove indexes.
        // Only inspect declared siblings when this structural change happens.
        if (Array.isArray(parent) && copy.length !== parent.length) {
          for (const sibling of lens.parent.propertyLenses()) {
            const key = sibling.property;
            if (
              key === 'length' ||
              (isArrayIndex(key) && parent[Number(key)] !== copy[Number(key)])
            ) {
              structuralChanges.add(sibling);
              for (const descendant of sibling.descendants())
                structuralChanges.add(descendant);
            }
          }
        }
        value = copy;
      }
    }
    if (!initialize && this.rootValues[root.key] === value) return;
    this.rootValues[root.key] = value;

    const affected = new Set([
      root,
      ...path,
      ...state.descendants(),
      ...structuralChanges,
    ]);
    return runSequentially([...affected], (source) => {
      const patch = this.patches.get(source);
      if (!patch) return;
      return this.execute(patch.program, {
        cursor: this.automaton.createCursor(),
        templateLevel: 0,
        values: this.rootValues,
        valuesStack: [],
        outputStack: [],
      });
    });
  }

  private executeItem(
    program: Program<F>,
    exec: ExecuteState<F>,
    region: ItemFrame
  ) {
    const start = exec.cursor.offset;
    exec.values = region;
    const pending = this.execute(program, exec, region.key);
    const finish = () => {
      region.length = exec.cursor.offset - start;
    };
    if (pending) return pending.then(finish);
    finish();
  }

  private iterate(
    exec: ExecuteState<F>,
    iterator: IteratorRegion,
    body: Program<F>
  ) {
    const start = exec.cursor.offset;
    exec.valuesStack.push(exec.values);
    const pending = runSequentially(iterator.items, (region) =>
      this.executeItem(body, exec, region)
    );
    const finish = () => {
      iterator.length = exec.cursor.offset - start;
      exec.values = exec.valuesStack.pop()!;
    };
    if (pending) return pending.then(finish);
    finish();
  }

  private execute(
    program: Program<F>,
    exec: ExecuteState<F>,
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
        case InstructionEnum.ReadProperty:
          currentValue = currentValue?.[instruction.property];
          break;
        case InstructionEnum.MapState:
          currentValue = instruction.func(currentValue);
          exec.values[instruction.targetKey] = currentValue;
          break;

        case InstructionEnum.Advance:
          exec.cursor.advance(instruction.count);
          break;
        case InstructionEnum.AdvanceRegion:
          exec.cursor.advance(exec.values[instruction.regionsKey].length);
          break;
        case InstructionEnum.UpdateArray:
          exec.cursor.setValue(currentValue);
          break;
        case InstructionEnum.UpdateObject:
          exec.cursor.setProperty(instruction.property, currentValue);
          break;
        case InstructionEnum.Effect:
          instruction.func(currentValue);
          break;
        case InstructionEnum.Jump:
          instructionIdx += instruction.steps;
          break;
        case InstructionEnum.PopOutput:
          popOutput(exec);
          break;
        case InstructionEnum.PushOutput:
          pushOutput(exec, this.automaton.createCursor(instruction.output));
          exec.templateLevel = instruction.templateLevel;
          exec.valuesStack = [...exec.valuesStack, exec.values];
          exec.values = instruction.values;
          break;
        case InstructionEnum.PushProperty:
          exec.cursor.pushProperty(instruction.prop);
          exec.outputStack.push(null);
          break;
        case InstructionEnum.PushChildren:
          exec.cursor.pushChildren();
          exec.outputStack.push(null);
          break;
        case InstructionEnum.PushIndex:
          exec.cursor.pushIndex();
          exec.outputStack.push(null);
          break;
        case InstructionEnum.PushConditional:
        case InstructionEnum.SetVisibility: {
          const region: ConditionalRegion<F> =
            exec.values[instruction.regionsKey];
          const cursor = exec.cursor;
          const offset = cursor.offset;
          if (
            type === InstructionEnum.SetVisibility ||
            instruction.setVisibility
          ) {
            if (currentValue && region.hidden !== undefined) {
              region.length = cursor.insert(region.hidden);
              region.hidden = undefined;
              cursor.seek(offset);
            } else if (!currentValue && region.hidden === undefined) {
              region.hidden = cursor.remove(region.length);
              region.length = 0;
            }
          }
          if (type === InstructionEnum.SetVisibility)
            cursor.advance(region.length);
          else if (region.hidden !== undefined)
            pushOutput(exec, this.automaton.createCursor(region.hidden));
          else pushOutput(exec, cursor, region);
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
          const start = exec.cursor.offset;
          const operations = reconcile(currentValue ?? [], regions, {
            // New items have zero width until their detached initializer commits.
            length: 0,
            offset: start,
            itemKey: instruction.itemKey,
          });
          exec.valuesStack.push(exec.values);
          // Reconcile plans offsets before nested patches change item widths.
          let shift = 0;
          const pending = runSequentially(operations, (operation) => {
            const cursor = exec.cursor;
            if (operation.type === 'remove') {
              cursor.seek(operation.offset + shift);
              cursor.remove(operation.length);
              iterator.length -= operation.length;
              return;
            }
            if (operation.type === 'move') {
              cursor.move(
                operation.fromOffset + shift,
                operation.toOffset + shift,
                regions[operation.to].length
              );
              return;
            }
            const region = regions[operation.index];
            cursor.seek(operation.offset + shift);
            if (operation.type === 'insert') {
              return this.initializeClone(
                instruction,
                region,
                exec.valuesStack,
                exec.templateLevel,
                (clone) => {
                  region.length = cursor.insert(clone);
                  iterator.length += region.length;
                  shift += region.length;
                }
              );
            }
            const before = region.length;
            const result = this.executeItem(instruction.loopBody, exec, region);
            const adjust = () => {
              const delta = region.length - before;
              iterator.length += delta;
              shift += delta;
            };
            if (result) return result.then(adjust);
            adjust();
          });
          const finish = () => {
            exec.values = exec.valuesStack.pop()!;
            if (instruction.refresh) {
              exec.cursor.seek(start);
              return this.iterate(exec, iterator, instruction.refresh);
            }
            exec.cursor.seek(start + iterator.length);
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

// Array indices use the canonical ECMAScript unsigned 32-bit property names,
// excluding 2^32 - 1 (which is an ordinary property, not an index).
function isArrayIndex(key: PropertyKey): key is number | string {
  if (typeof key === 'symbol') return false;
  const number = Number(key);
  return (
    Number.isInteger(number) &&
    number >= 0 &&
    number < 0xffffffff &&
    String(number) === String(key)
  );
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

interface Frame<F> {
  cursor: Cursor<F>;
  templateLevel: number;
  values: Values;
  valuesStack: Values[];
  conditional?: { region: ConditionalRegion<F>; offset: number; width: number };
}
interface ExecuteState<F> extends Frame<F> {
  // Ordinary navigation is restored by Cursor.pop(). Only a switch of
  // execution context (template or conditional) needs a saved frame.
  outputStack: (Frame<F> | null)[];
}
function pushOutput<F>(
  exec: ExecuteState<F>,
  cursor: Cursor<F>,
  region?: ConditionalRegion<F>
) {
  const { templateLevel, values, valuesStack } = exec;
  exec.outputStack.push({
    cursor: exec.cursor,
    templateLevel,
    values,
    valuesStack,
    conditional: region && {
      region,
      offset: cursor.offset,
      width: cursor.width,
    },
  });
  exec.cursor = cursor;
}
function popOutput<F>(exec: ExecuteState<F>) {
  const frame = exec.outputStack.pop();
  if (frame === undefined) throw Error('Output stack underflow');
  if (frame === null) return exec.cursor.pop();
  exec.cursor = frame.cursor;
  exec.values = frame.values;
  exec.valuesStack = frame.valuesStack;
  exec.templateLevel = frame.templateLevel;
  if (frame.conditional) {
    const { region, offset, width } = frame.conditional;
    region.length += exec.cursor.width - width;
    exec.cursor.seek(offset + region.length);
  }
}
function valueFrame<F>(exec: ExecuteState<F>, key: symbol) {
  if (key in exec.values) return exec.values;
  for (let i = exec.valuesStack.length - 1; i >= 0; i--) {
    if (key in exec.valuesStack[i]) return exec.valuesStack[i];
  }
}
