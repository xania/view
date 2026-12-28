# Reactivity architecture

## Data architecture and flow

### Declaration and rendering

Only the renderer sees the view declaration. It calls construction methods on
`Automaton<F>` immediately. Static declarations produce initialized output
without a build program. A fully static view has no patch programs.

The renderer's compiler owns scopes, bindings, advancement sequences and
traversal generation. For a given backend and starting position, patch
structure follows the declaration independently of the live data. JSON
preserves nested arrays. DOM flattens arrays in child sequences, including
inside templates. When `appendArray()` returns `Flattened`, the renderer
continues in the parent context, sharing its advancements and omitting both
the construction pop and the corresponding patch traversal.

An automaton owns its construction stack. It reports the width of the
current sequence, or undefined for an object. `beginTemplate()` switches
construction to detached output and `endTemplate()` restores the parent.
A template is a retained fragment of type F. Clone it before initialization.
JSON uses arrays and DOM uses document fragments. Insertion can consume a
fragment, so use the returned width. Never inspect it in the interpreter.

### Property lenses

Each lens owns a lazy map from property keys to canonical `PropState`
declarations. Repeating a path reuses every step and its symbol. The map
has the parent's lifetime and never holds sandbox values. Construction is
restricted to the cache; numeric keys and their string forms are the same
JavaScript property.

The compiler emits structural property reads and groups bindings by their
deepest writable path. A function can observe its entire input, so a path
after a mapping still depends on the mapping's input. Item properties read
from the current item frame. Neither transformations nor item frames provide
writable paths.

The sandbox reads from the live root and copies just the objects along a
written path, preserving other branches and shared initial declarations.
Run the selected patch, ancestor observers and descendants of the replaced
value, each with its own cursor. A whole-state write includes every property
path. A leaf write never runs an unaffected sibling's program. Array index
extension and length truncation additionally invalidate changed length or
index bindings, including nested observers. An undefined root reset uses
the initial declaration for reads and writes; nullable or optional leaf
update commands receive the actual property value.

### Streaming in declaration order

Rendering exposes each ready prefix of the view as traversal proceeds. If a
`ForEach` is followed by a pending promise, its initial items must already be
visible while the promise is pending. Traversal can resume with the remaining
siblings when the promise resolves.

Initial iterator items execute sequentially. Each item's patch execution must
finish before its clone is appended to the parent target and the next item is
processed. Synchronous items remain synchronous; a pending item pauses traversal
while leaving the completed prefix visible.

**An iterator's initial offset is its position in the output when no dynamic
data is present.** Earlier iterators contribute zero items to this calculation,
even if they have already emitted items during streaming. For example,
with two lists separated by one literal, the second list has template offset
`1`. Its live output index is `1` plus the current output width of the first
list. Patches must reach the second list even after the first grows or shrinks.
The [streaming sibling-list test](./test/render-for-each.test.ts) exercises this
with a separator that resolves after the first list is visible.

### Sandbox and execution

Sandbox owns values, patch lookup, instruction execution and reconciliation.
It uses a fresh `Cursor<F>` for each root execution and detached initializer.
Cursors own output navigation and mutation. Sandbox never indexes output,
clones native nodes itself or interprets a backend's representation. Shared
instructions can have different traversal sequences for different backends.

Initialize each new item on a detached clone. During render, commit it with
`appendFragment`. During reconciliation, reserve zero width and adjust later
operations by the width returned by `insert`. Removal returns detached output
and leaves the cursor at the gap. Moves preserve identity and use the
destination index after removal. The interpreter can seek within a sequence
when visiting items out of order.

The web package owns `DomAutomaton` and its cursor. Both web and JSON cursors
share the platform-independent `OutputCursor` stack in reactivity.
The DOM implementation covers tagged elements, scalar attributes, text,
conditionals and lists. Construction and patching share the same property
writer. Boolean HTML attributes use presence for true and absence for false.
ARIA and data attributes keep their string values. Form controls also receive
live value, checked and selected updates after user edits.
Event redesign and native DOM dispatch are deferred. The kitchensink owns its
control listener and passes commands to the sandbox.
Future remoting should transfer initialized output, state and retained patches.
Transport and attachment to existing output are outside this implementation.

### Array patch cursors

Each active array has an absolute live cursor. Every output instruction starts
at that cursor and leaves it ready for its successor. `UpdateArray` consumes one
slot. `PushIndex` consumes one parent slot before entering a child target with
its own cursor. Returning from that target restores the advanced parent cursor.

During construction each array and iterator target owns an append-only
`Advancements` sequence. Existing output contributes one initial advance.
Each declaration registers its advancement after its patches have been
prepared. A child target does this after propagating its patches to the
parent. A conditional or iterator contributes one `AdvanceRegion(regionsKey)`
entry regardless of its current visible width.

Each `Patch` has its own `advancementIndex`. Preparing a binding flushes the
entries since that index and skips the upcoming entry because the binding
will consume it. Consecutive static entries merge into `Advance(count)` only
when emitted, so adding content never changes another patch's position.
Execution uses the plain instruction array and reads each skipped region's
visible length from the enclosing values frame.

Only `ForEach` item programs flush trailing advances. Conditional bodies can
stop after their last update, even inside an item. On exit, a visible
conditional adjusts its stored width by the change in array length and moves
the cursor to its start plus that width. A hidden body runs separately and
consumes zero parent slots.

The same item program runs for every item, including
the last. After synchronous or asynchronous completion, cursor movement gives
the item's rendered length. Sequential iteration continues directly from there.

Each iterator stores its items and total rendered length under its stable
`regionsKey` in the enclosing values frame. Initial items run against detached
clones starting at zero and append in order. Each clone gets its own nested
region metadata. Shared state updates the template for future clones, while
bindings to enclosing items use the live parent frame.

Each iterator target owns an array of initialization patches, one per
template scope. The last patch doubles as the local item update program.
Child targets build partial programs for those patches and wrap them in
their traversal instructions on exit. Only reactive dependencies go into
the state patch map.

Level zero represents live output. A template at level
`n` has bindings only for items deeper than `n`. For example, with groups,
rows and cells, a cell inserted into the group template can read its row and
cell. In the row template it can read only the cell. The builder omits the
unavailable reads, mappings and writes and preserves their output positions
using the ordinary advancement rules.

Entering a shared template sets the active template level. Leaving it restores
the previous level. The executor runs one matching program from the insertion
offset. Replacements use the local item patch. Bindings driven by the list
source stay in the refresh pass that also covers retained items.

Reconciliation can visit items out of order. Each operation starts at its
planned offset adjusted by the accumulated width changes from earlier item
patches. Insertions, removals and item width changes update the total length.
The next sibling starts at the iterator's entry cursor plus its final length,
regardless of which operation ran last.

Conditionals use the same sibling ordering as iterators. Each instance owns
one region in its enclosing frame. A visible body streams into the parent.
Hiding it moves its output into a detached fragment and sets its visible width to
zero. Body patches keep running against that fragment until the region is shown
again at its current position.

Treat the intended separation above as design direction and inspect the code for
what is implemented. Experimental tests and unfinished branches are not additional
architectural commitments.

## Code entry points

- [render.ts](./lib/render.ts): view traversal and binding registration.
- [program.ts](./lib/program.ts): instruction vocabulary.
- [sandbox.ts](./lib/sandbox.ts): state and execution.
- [compiler.ts](./lib/compiler.ts): patch assembly and traversal generation.
- [automaton.ts](./lib/automaton.ts): construction and cursor contracts.
- [json-automaton.ts](./lib/json-automaton.ts) and [dom-automaton.ts](../web/lib/dom-automaton.ts):
  platform-specific construction and cursor implementations.
