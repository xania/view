# Reactivity architecture

## Data architecture and flow

This records the intended architecture described by the author. Subsequent
building blocks will be refined one at a time.

### Server: declaration and rendering

The view declaration lives exclusively on the server. Only `render` sees it.
Rendering produces instructions for the sandbox: instructions to build the static
output structure, and patch instructions to keep that output consistent with
changing data.

**The render phase derives the program from the view declaration alone.**
For a given view structure, static analysis produces the same templates,
bindings, and build and patch instructions for any input data. Executing those
instructions against the input data determines the live output, including which
conditional bodies are visible and which items appear in a list.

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

### Sandbox: construction and ongoing execution

The sandbox receives and executes the build and patch instructions. Events
captured in the sandbox trigger patches as data changes. Ongoing updates execute
within this model; they do not dispatch back to the server-side view declaration.

The sandbox can potentially run anywhere when a proxy is placed around it.
Server-side rendering and sandbox execution are separate responsibilities even
when they happen in the same environment.

### Consequences for changes

- Keep access to the view declaration on the rendering side of the boundary.
- Express sandbox construction and updates through instructions; preserve its
  ability to execute without the view declaration.
- Follow events through data changes and patch execution when reasoning about
  output consistency.
- Preserve the potential to proxy sandbox execution across environments.

The instruction transport, proxy contract, and precise event/data semantics are
still to be refined. This architecture does not yet specify serialization,
network topology, or where every event handler executes.

## Relationship to the current implementation

The implementation currently renders initial output through an `Automaton` while
assembling patch programs. `Sandbox` executes updates using those programs. The
in-process API and its live objects/functions do not by themselves establish a
complete remotely executable build/patch protocol.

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
Hiding it moves its output into a detached array and sets its visible width to
zero. Body patches keep running against that array until the region is shown
again at its current position.

Treat the intended separation above as design direction and inspect the code for
what is implemented. Experimental tests and unfinished branches are not additional
architectural commitments.

## Code entry points

- [render.ts](./lib/render.ts): view traversal and binding registration.
- [program.ts](./lib/program.ts): instruction vocabulary.
- [sandbox.ts](./lib/sandbox.ts): program assembly and execution.
- [automaton.ts](./lib/automaton.ts) and [json-automaton.ts](./lib/json-automaton.ts):
  output construction interface and concrete backend.

![Server rendering and sandbox execution](./docs/data-flow.svg)
