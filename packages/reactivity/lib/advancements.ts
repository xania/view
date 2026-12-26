import { type Advancement, InstructionEnum, type Program } from './program';

export interface Patch<F = unknown> {
  program: Program<F>;
  advancementIndex: number;
}

export function createPatch<F = unknown>(): Patch<F> {
  return { program: [], advancementIndex: 0 };
}

const ADVANCE_ONE = Object.freeze({ type: InstructionEnum.Advance, count: 1 });

export class Advancements {
  private readonly instructions: Advancement[] = [];

  constructor(initialLength = 0) {
    if (initialLength > 0) {
      this.instructions.push({
        type: InstructionEnum.Advance,
        count: initialLength,
      });
    }
  }

  advance() {
    this.instructions.push(ADVANCE_ONE);
  }

  advanceRegion(regionsKey: symbol) {
    this.instructions.push({ type: InstructionEnum.AdvanceRegion, regionsKey });
  }

  prepare<F>(patch: Patch<F>) {
    this.flush(patch);
    // The binding consumes the declaration that the target will register next.
    patch.advancementIndex++;
  }

  flush<F>(patch: Patch<F>) {
    // Merge only while emitting. Other patches may start inside this run.
    let count = 0;
    for (let i = patch.advancementIndex; i < this.instructions.length; i++) {
      const instruction = this.instructions[i];
      if (instruction.type === InstructionEnum.Advance) {
        count += instruction.count;
      } else {
        if (count) patch.program.push({ type: InstructionEnum.Advance, count });
        count = 0;
        patch.program.push(instruction);
      }
    }
    if (count) patch.program.push({ type: InstructionEnum.Advance, count });
    patch.advancementIndex = this.instructions.length;
  }
}
