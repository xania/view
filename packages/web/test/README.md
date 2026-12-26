# DOM coverage

The web suite exercises the same rendering scenarios as the [reactivity suite](../../reactivity/test) through `DomAutomaton` and `renderDOM` in jsdom. Keep the observable behavior aligned when adding regressions. A single test can cover several related JSON assertions.

| Reactivity tests | Web counterparts |
| --- | --- |
| State and synchronous rendering | [State](render-state.test.ts), [element attributes and forms](dom-cursor.test.ts) |
| Children | [Children](render-children.test.ts), [state](render-state.test.ts) |
| Async and combined features | [Async](render-async.test.ts), [streaming insertions](dom-cursor.test.ts), [promised state](render-state.test.ts) |
| Conditional, template conditional and conditional region experiments | [Conditionals](render-conditional.test.ts), [hidden clones](dom-cursor.test.ts) |
| ForEach | [Lists](render-for-each.test.ts), [children](render-children.test.ts), [async](render-async.test.ts), [moves](reconcile.test.ts) |
| Regression | Cousin bindings in [state](render-state.test.ts), nested rows in [lists](render-for-each.test.ts), mixed regions in [conditionals](render-conditional.test.ts) and [async](render-async.test.ts) |
| Cursor and output contracts | [Cursor](cursor.test.ts), [static declarations](render-state.test.ts) |
| Reconciliation | [DOM operations and identity](reconcile.test.ts) share the [variable-width transitions](../../reactivity/test/reconcile-cases.ts) with the core operation tests |

DOM arrays flatten into child sequences. Use a nested element to test a distinct
child cursor. Project structured JSON values into text and scalar attributes.
Check individual child nodes when a test depends on sibling positions, since
`textContent` alone cannot detect merged slots. Reconciliation operation records
are tested in core. Web tests check their effect on live nodes.

Event dispatch is deferred. The combined test updates the sandbox directly.
