import { Advancements, createPatch, type Patch } from './advancements';
import { AppendResult, type Automaton, type ObjectEvents } from './automaton';
import { InstructionEnum, type Program, type Instruction } from './program';
import { RootScope, Scope, Func, ItemState, Lense, PropState } from './state';
import { Sandbox, ConditionalRegion, ListRegion } from './sandbox';

enum Kind {
  Array,
  Object,
  Iterator,
}
interface Context<F> {
  scope: Scope;
  values: Record<symbol, any>;
  children?: boolean;
  patches?: Map<Lense, Patch<F>>;
  initializerParts?: Map<Patch<F>, Patch<F>>;
}
interface Sequence<F> extends Context<F> {
  type: Kind.Array;
  advancements: Advancements;
}
interface IteratorContext<F> extends Context<F> {
  type: Kind.Iterator;
  list: Lense;
  listState: Lense;
  initializers: Patch<F>[];
  item: ItemState;
  advancements: Advancements;
  regionsKey: symbol;
}
type Target<F> =
  | Sequence<F>
  | IteratorContext<F>
  | (Context<F> & { type: Kind.Object; prop?: string });
type Destination<F> = Lense | Patch<F>;

// A transformation can depend on its entire input. Item paths run in
// the item frame, while writable paths have their own patch destination.
function dependency(lense: Lense): Lense {
  while (
    lense instanceof Func ||
    (lense instanceof PropState && !lense.writable)
  )
    lense = lense.parent;
  return lense;
}

function* childPatches<F>(
  target: Target<F>
): Generator<[Destination<F>, Patch<F>]> {
  if (target.patches) yield* target.patches;
  if (target.initializerParts) yield* target.initializerParts;
}

function getPatch<K, F>(patches: Map<K, Patch<F>>, key: K) {
  let patch = patches.get(key);
  if (!patch) {
    patch = createPatch<F>();
    patches.set(key, patch);
  }
  return patch;
}

export class Compiler<F> {
  private readonly automaton: Automaton<F>;
  private currentTarget: Target<F>;
  private readonly targetStack: Target<F>[] = [];
  constructor(private readonly sandbox: Sandbox<F>) {
    this.automaton = sandbox.automaton;
    const root = {
      scope: RootScope,
      values: sandbox.rootValues,
      patches: sandbox.patches,
    };
    const width = this.automaton.width;
    this.currentTarget =
      width === undefined
        ? { ...root, type: Kind.Object }
        : { ...root, type: Kind.Array, advancements: new Advancements(width) };
  }
  get scope() {
    return this.currentTarget.scope;
  }
  private destinations(source: Lense): Destination<F>[] {
    const destinations: Destination<F>[] = [source];
    if (!(source instanceof ItemState)) return destinations;

    for (let i = 0; i <= this.targetStack.length; i++) {
      const target = this.targetStack[i] ?? this.currentTarget;
      if (target.type !== Kind.Iterator) continue;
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

  private targetPatch(target: Target<F>, destination: Destination<F>) {
    if ('program' in destination) {
      if (
        target.type === Kind.Iterator &&
        target.initializers.includes(destination)
      )
        return destination;
      return getPatch((target.initializerParts ??= new Map()), destination);
    }
    if (target.type === Kind.Iterator && destination === target.item)
      return target.initializers[target.initializers.length - 1];
    return getPatch((target.patches ??= new Map()), destination);
  }

  private patch(target: Target<F>, destination: Destination<F>) {
    const patch = this.targetPatch(target, destination);
    if (target.type !== Kind.Object) target.advancements.prepare(patch);
    return patch.program;
  }

  popIterator(items?: any[] | void) {
    const currentTarget = this.currentTarget;
    if (currentTarget.type !== Kind.Iterator) throw Error('Expected iterator');
    const template = this.automaton.endTemplate();
    this.restoreParent();
    const parent = this.arrayTarget();
    const { item, list, listState, regionsKey, values } = currentTarget;
    // All item programs must finish at the end, even for static items.
    const initializers = currentTarget.initializers.map((patch) => {
      currentTarget.advancements.flush(patch);
      return patch.program;
    });
    const loopBody = initializers[parent.scope.level];
    for (const [, patch] of childPatches(currentTarget))
      currentTarget.advancements.flush(patch);

    const plan = {
      template,
      itemKey: item.key,
      values,
      regionsKey,
      initializers,
    };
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
        ...plan,
        source: list.key,
        key: Symbol('reconcile-key'),
        loopBody,
        refresh,
      });
      if (refresh && source instanceof Lense && source.writable) {
        appendTemplateUpdate(program, currentTarget, template, refresh);
      }
    }

    for (const [destination, { program: updates }] of childPatches(
      currentTarget
    )) {
      if (sources.includes(destination)) continue;
      const outer = this.patch(parent, destination);
      if (destination instanceof Lense && destination.writable)
        appendTemplateUpdate(outer, currentTarget, template, updates);
      outer.push({
        type: InstructionEnum.Iterate,
        regionsKey,
        key: Symbol('cursor-key'),
        loopBody: updates,
      });
    }
    parent.advancements.advanceRegion(regionsKey);

    if (items)
      return this.sandbox.initializeItems(
        items,
        plan,
        parent.values,
        parent.scope.level
      );
  }
  private arrayTarget(): Sequence<F> | IteratorContext<F> {
    const currentTarget = this.currentTarget;
    if (
      currentTarget.type !== Kind.Array &&
      currentTarget.type !== Kind.Iterator
    ) {
      throw Error('A dynamic region requires an array or iterator target');
    }

    return currentTarget;
  }

  pushIterator(list: Lense, item: ItemState) {
    const parent = this.arrayTarget();
    const regionsKey = Symbol('regions');
    parent.values[regionsKey] = new ListRegion();
    this.automaton.beginTemplate();
    this.pushTarget({
      type: Kind.Iterator,
      list,
      listState: dependency(list),
      initializers: Array.from(
        { length: parent.scope.level + 1 },
        createPatch<F>
      ),
      item,
      scope: item.scope,

      advancements: new Advancements(),
      regionsKey,
      values: {},
    });
  }

  pushConditional(visible: Lense<boolean>, initial: boolean | undefined) {
    const parent = this.arrayTarget();
    const regionsKey = Symbol('regions');
    const region = new ConditionalRegion<F>();
    parent.values[regionsKey] = region;

    if (!initial) this.automaton.beginTemplate();
    const start = this.automaton.width!;
    const sources = this.destinations(dependency(visible));
    const body: Sequence<F> = {
      type: Kind.Array,
      scope: parent.scope,
      values: parent.values,
      advancements: new Advancements(),
    };
    for (const source of sources) this.targetPatch(body, source);
    this.pushTarget(body);
    return () => {
      if (initial) region.length = this.automaton.width! - start;
      else region.hidden = this.automaton.endTemplate();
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

  private pushTarget(nextTarget: Target<F>) {
    this.targetStack.push(this.currentTarget);
    this.currentTarget = nextTarget;
  }

  appendLiteral(value: string | number | boolean) {
    if (typeof value === 'boolean') this.automaton.appendValue(value);
    else this.automaton.appendText(value);
    if (this.currentTarget.type !== Kind.Object)
      this.currentTarget.advancements.advance();
  }
  appendValue<T>(lense: Lense<T>, value?: T) {
    const target = this.currentTarget;
    this.automaton.appendValue(value);
    const write: Instruction<F> =
      target.type === Kind.Object
        ? { type: InstructionEnum.UpdateObject, property: target.prop! }
        : { type: InstructionEnum.UpdateArray };
    const binding = appendStateRead<F>(lense, []);
    for (const destination of this.destinations(dependency(lense))) {
      this.patch(target, destination).push(...binding, write);
    }
    if (target.type !== Kind.Object) target.advancements.advance();
  }
  private nested() {
    const parent = this.currentTarget;
    return { scope: parent.scope, values: parent.values };
  }
  pushArray() {
    if (this.automaton.appendArray() === AppendResult.Flattened) return false;
    this.pushTarget({
      ...this.nested(),
      type: Kind.Array,
      advancements: new Advancements(),
    });
    return true;
  }
  pushChildren() {
    this.automaton.pushChildren();
    this.pushTarget({
      type: Kind.Array,
      scope: this.scope,
      values: this.currentTarget.values,
      advancements: new Advancements(),
      children: true,
    });
  }
  appendObject(type?: string, handlers?: ObjectEvents) {
    this.automaton.appendObject(type, handlers);
    this.pushTarget({ ...this.nested(), type: Kind.Object });
  }
  selectProperty(prop: string) {
    if (this.currentTarget.type !== Kind.Object) throw Error('Expected object');
    this.currentTarget.prop = prop;
    this.automaton.selectProperty(prop);
  }
  private restoreParent() {
    const parent = this.targetStack.pop();
    if (!parent) throw Error('cannot pop out root');
    this.currentTarget = parent;
    return parent;
  }

  popTarget(): void {
    const currentTarget = this.currentTarget;
    const parent = this.restoreParent();

    this.automaton.pop();
    for (const [destination, { program: updates }] of childPatches(
      currentTarget
    )) {
      const program = this.patch(parent, destination);
      // Derive navigation only when a child actually has patches.
      if (currentTarget.children)
        program.push({ type: InstructionEnum.PushChildren });
      else if (parent.type === Kind.Object)
        program.push({
          type: InstructionEnum.PushProperty,
          prop: parent.prop!,
        });
      else program.push({ type: InstructionEnum.PushIndex });
      program.push(...updates);
      program.push({ type: InstructionEnum.PopOutput });
    }
    if (parent.type !== Kind.Object) parent.advancements.advance();
  }
}
function appendTemplateUpdate<F>(
  program: Program<F>,
  target: IteratorContext<F>,
  template: F,
  updates: Program<F>
) {
  program.push(
    {
      type: InstructionEnum.PushOutput,
      output: template,
      values: target.values,
      templateLevel: target.scope.level,
    },
    ...updates,
    { type: InstructionEnum.PopOutput }
  );
}

export function appendStateRead<F>(lense: Lense<any>, program: Program<F>) {
  const sub: Program<F> = [];

  while (true) {
    if (lense instanceof PropState) {
      sub.push({
        type: InstructionEnum.ReadProperty,
        property: lense.property,
      });
      lense = lense.parent;
    } else if (!(lense instanceof Func)) {
      sub.push({
        type: InstructionEnum.Read,
        key: lense.key,
        initial: lense.initial,
      });
      break;
    } else {
      sub.push({
        type: InstructionEnum.MapState,
        func: lense.func,
        sourceKey: lense.parent.key,
        targetKey: lense.key,
      });
      lense = lense.parent;
    }
  }

  for (let i = sub.length - 1; i >= 0; i--) {
    program.push(sub[i]);
  }

  return program;
}
