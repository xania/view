# Reactivity architecture

## Data architecture and flow

This records the intended architecture described by the author. Subsequent
building blocks will be refined one at a time.

### Server: declaration and rendering

The view declaration lives exclusively on the server. Only `render` sees it.
Rendering produces instructions for the sandbox: instructions to build the static
output structure, and patch instructions to keep that output consistent with
changing data.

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
