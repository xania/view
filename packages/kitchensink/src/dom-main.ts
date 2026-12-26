import {
  children,
  ForEach,
  If,
  render,
  type as tag,
  update,
  useState,
  type State,
} from "@xania/reactivity";
import { DomAutomaton } from "@xania/web";
import { renderDomShell } from "./shell";
import "./styles.css";

type Todo = { id: number; title: string; done: boolean };

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("App root was not found");

const { init, status, countValue, visibleValue, todoValue, nodeCount } =
  renderDomShell(app);

const count = useState(2);
const visible = useState(true);
const todos = useState<Todo[]>([
  { id: 1, title: "Mount the DOM", done: true },
  { id: 2, title: "Move an existing row", done: false },
]);
let nextId = 3;

function h(name: string, props: Record<string, unknown>, ...body: unknown[]) {
  return { [tag]: name, [children]: body, ...props };
}

function button(
  action: string,
  label: unknown,
  props: Record<string, unknown> = {},
) {
  return h(
    "button",
    {
      type: "button",
      class: "todo-inline-button",
      "data-control-action": action,
      ...props,
    },
    label,
  );
}

function metric(label: string, value: unknown) {
  return h(
    "div",
    { class: "metric" },
    h("span", { class: "metric-label" }, label),
    h("strong", { class: "metric-value" }, value),
  );
}

const view = h(
  "section",
  { class: "dom-output" },
  If(
    visible,
    h(
      "article",
      { class: "hero-card" },
      h("p", { class: "eyebrow" }, "DomAutomaton"),
      h("h2", {}, "Live state"),
      h(
        "p",
        {},
        "Hide this panel, change the count, then show it again. The same nodes keep their updated values.",
      ),
      h(
        "div",
        { class: "metric-row" },
        metric("Count", count),
        metric(
          "Doubled",
          count.map((value) => value * 2),
        ),
        metric(
          "Open todos",
          todos.map((items) => items.filter((item) => !item.done).length),
        ),
      ),
    ),
  ),
  h(
    "article",
    { class: "todo-card" },
    h(
      "div",
      { class: "todo-item-actions" },
      button("setCount", "Set count to 7", {
        disabled: count.map((value) => value === 7),
      }),
      button("hideHero", "Hide hero", {
        disabled: visible.map((shown) => !shown),
      }),
    ),
    h("h3", {}, "Todos"),
    h(
      "div",
      { class: "todo-item-actions" },
      h("input", {
        type: "text",
        "aria-label": "New todo",
        placeholder: "New todo",
        id: "todoTitle",
      }),
      button("addTodo", "Add"),
      button("reverse", "Reverse order", {
        disabled: todos.map((items) => items.length < 2),
      }),
    ),
    If(
      todos.map((items) => !items.length),
      h(
        "p",
        { class: "empty-state" },
        "No todos. Add one to start a new list.",
      ),
    ),
    h(
      "ul",
      { class: "todo-list" },
      ForEach(todos, (todo) =>
        h(
          "li",
          {
            class: todo.map((item) =>
              item.done ? "todo-item done" : "todo-item",
            ),
          },
          h(
            "span",
            {},
            todo.map((item) => item.title),
          ),
          h(
            "div",
            { class: "todo-item-actions" },
            h(
              "span",
              { class: "todo-badge" },
              todo.map((item) => (item.done ? "done" : "open")),
            ),
            button(
              "toggleTodo",
              todo.map((item) => (item.done ? "Mark open" : "Mark done")),
              {
                "data-todo-id": todo.map((item) => item.id),
                "aria-pressed": todo.map((item) => item.done),
              },
            ),
          ),
        ),
      ),
    ),
  ),
);

async function mount(root: HTMLElement) {
  const sandbox = await render(view, new DomAutomaton(init));
  const title = init.querySelector<HTMLInputElement>("#todoTitle")!;

  function read<T>(state: State<T>): T {
    return sandbox.rootValues[state.key] ?? state.initial;
  }

  function paint() {
    countValue.textContent = String(read(count));
    visibleValue.textContent = read(visible) ? "shown" : "hidden";
    const size = read(todos).length;
    todoValue.textContent = `${size} ${size === 1 ? "item" : "items"}`;
    nodeCount.textContent = `${countNodes(init)} nodes`;
    status.textContent = "ready";
  }

  function command(control: HTMLElement) {
    switch (control.dataset.controlAction) {
      case "increment":
        return update(count, (n) => n + 1);
      case "decrement":
        return update(count, (n) => n - 1);
      case "setCount":
        return update(count, 7);
      case "toggle":
        return update(visible, (shown) => !shown);
      case "hideHero":
        return update(visible, false);
      case "addTodo": {
        const id = nextId++;
        const text = title.value.trim() || `Inspect node ${id}`;
        title.value = "";
        return update(todos, (items) => [
          ...items,
          { id, title: text, done: false },
        ]);
      }
      case "reverse":
        return update(todos, (items) => [...items].reverse());
      case "deleteTodo":
        return update(todos, (items) => items.slice(1));
      case "markDoneTodo":
      case "completeTodo":
      case "toggleTodo": {
        const action = control.dataset.controlAction;
        return update(todos, (items) => {
          const id =
            action === "toggleTodo"
              ? Number(control.dataset.todoId)
              : items[0]?.id;
          return items.map((item) =>
            item.id === id
              ? { ...item, done: action === "markDoneTodo" || !item.done }
              : item,
          );
        });
      }
    }
  }

  // Keep input handling in the demo shell. The same listener handles cloned rows.
  root.addEventListener("click", async (event) => {
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest<HTMLElement>("[data-control-action]");
    if (!control) return;
    const action = command(control);
    if (!action) return;
    status.textContent = "updating";
    try {
      await sandbox.process(action);
      paint();
    } catch (error) {
      reportError(error);
    }
  });
  paint();
}

function countNodes(parent: Node): number {
  let count = 0;
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    count += 1 + countNodes(child);
  }
  return count;
}

function reportError(error: unknown) {
  status.textContent = "failed";
  init.textContent = error instanceof Error ? error.message : String(error);
}

void mount(app).catch(reportError);
