// @vitest-environment jsdom
import { expect, it } from "vitest";

it("patches the mounted demo through moves, hiding and emptying the list", async () => {
  document.body.innerHTML = '<main id="app"></main>';
  await import("../src/dom-main");
  const get = (selector: string) =>
    document.querySelector<HTMLElement>(selector)!;
  const click = async (action: string) => {
    get(`[data-control-action="${action}"]`).click();
    await Promise.resolve();
    expect(get("#status").textContent).toBe("ready");
  };

  const hero = get(".hero-card");
  const row = get(".todo-item");
  const size = get("#nodeCount").textContent;
  await click("hideHero");
  expect(hero.isConnected).toBe(false);
  expect(get("#nodeCount").textContent).not.toBe(size);
  await click("setCount");
  await click("toggle");
  expect(get(".hero-card")).toBe(hero);
  expect(get(".metric-value").textContent).toBe("7");
  expect(get('[data-control-action="setCount"]').hasAttribute("disabled")).toBe(
    true,
  );
  await click("increment");
  expect(get(".metric-value").textContent).toBe("8");

  await click("reverse");
  expect(get(".todo-item:last-child")).toBe(row);
  await click("toggleTodo");
  expect(get(".todo-item").classList.contains("done")).toBe(true);
  await click("deleteTodo");
  await click("deleteTodo");
  expect(document.querySelector(".todo-item")).toBeNull();
  expect(get(".empty-state")).toBeTruthy();
  expect(get('[data-control-action="reverse"]').hasAttribute("disabled")).toBe(
    true,
  );
  document.querySelector<HTMLInputElement>("#todoTitle")!.value = "New row";
  await click("addTodo");
  expect(get(".todo-item").textContent).toContain("New row");
  expect(document.querySelector(".empty-state")).toBeNull();
  await click("toggleTodo");
  expect(get("[data-todo-id]").getAttribute("aria-pressed")).toBe("true");
});
