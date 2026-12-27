import type { Lense, State, Value } from '../state';

// Whole states retain their optional Value semantics. A property can only
// be cleared if its declared type permits undefined.
export type UpdateValue<T, S> = S extends State ? Value<T> : T | Promise<T>;

type CommandValue<T, S> =
  | UpdateValue<T, S>
  | ((current: T) => UpdateValue<T, S>);

export class UpdateCommand<T, S extends Lense<T, true> = State<T>> {
  constructor(
    public state: Lense<T, true> & S,
    public value: CommandValue<NoInfer<T>, S>
  ) {}
}

export function update<T, S extends Lense<T, true> = State<T>>(
  state: Lense<T, true> & S,
  value: CommandValue<NoInfer<T>, S>
) {
  return new UpdateCommand<T, S>(state, value);
}
