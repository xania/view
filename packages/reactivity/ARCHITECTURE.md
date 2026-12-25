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

Each iterator declaration has a stable `regionsKey`. The sandbox stores its
region array under that key in the enclosing values frame. During traversal,
an iterator body introduces a scope carrying its item. Targets inside the
body inherit that scope, so a nested list can identify its enclosing item
directly. Top-level iterators
use the root frame. A nested iterator initializes inside each newly created
parent item's frame, including when its source is root state. Reconciliation
and iteration retain that array on their loop cursor while the item body runs
with a different frame. Sibling offsets read the preceding iterators' regions
from the same enclosing frame.

When an item emits a nested list or conditional directly into its parent's
array, the item's width includes that output. The sandbox measures the change
after each item patch finishes, including asynchronous work. Later operations
in the same reconciliation adjust their planned offsets by that change.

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
