// @vitest-environment jsdom
import { expect, it } from "vitest";

it("renders and updates the JSON preview through the package entry point", async () => {
  document.body.innerHTML = '<main id="app"></main>';
  await import("../src/main");
  const preview = document.querySelector("#preview")!;
  await expect.poll(() => preview.textContent).toContain('"count": 2');
  document.querySelector<HTMLButtonElement>("#increment")!.click();
  await expect.poll(() => preview.textContent).toContain('"doubled": 6');
});
