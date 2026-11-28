// With Playwright installed, run: node --test tests/interface.playwright.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { join } = require("node:path");
const { chromium, devices, expect } = require("playwright/test");

const sizes = [
  ["iPhone 13", devices["iPhone 13"], 72],
  ["Pixel 7", devices["Pixel 7"], 72],
  ["Compact phone", { ...devices["iPhone 13"], viewport: { width: 320, height: 568 } }, 56],
  ["Pixel 7 landscape", devices["Pixel 7 landscape"], 56]
];
const storageKey = "zahid-tech-pins-v1";
const saved = JSON.stringify({
  pins: Array.from({ length: 80 }, (_, index) => ({
    number: index + 1, name: `Location ${index + 1}`, lat: 51.5 + index / 1000, lng: -0.1
  })),
  nextNumber: 81
});
const assets = {
  "/": ["index.html", "text/html"],
  "/styles.css": ["styles.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
  "/vendor/leaflet/leaflet.css": ["vendor/leaflet/leaflet.css", "text/css"],
  "/vendor/leaflet/leaflet.js": ["vendor/leaflet/leaflet.js", "text/javascript"]
};

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y;
}

test("Stage 1 interface on mobile viewports", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());

  for (const [name, device, saveHeight] of sizes) {
    await t.test(name, async t => {
      const context = await browser.newContext({ ...device, serviceWorkers: "block" });
      t.after(() => context.close());
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        const asset = url.origin === "http://localhost" && assets[url.pathname];
        if (!asset) return route.abort();
        const [path, contentType] = asset;
        return route.fulfill({ path: join(__dirname, "..", path), contentType });
      });
      await context.addInitScript(({ storageKey, saved }) => localStorage.setItem(storageKey, saved), { storageKey, saved });
      const page = await context.newPage();
      await page.goto("http://localhost/");

      const providers = page.locator("#providers button");
      await expect(providers).toHaveText(["Waze", "Google Maps", "Apple Maps"]);
      await expect(providers.nth(1)).toHaveAttribute("aria-pressed", "true");
      const boxes = await Promise.all((await providers.all()).map(button => button.boundingBox()));
      assert.ok(boxes[0].x < boxes[1].x && boxes[1].x < boxes[2].x);

      const save = page.getByRole("button", { name: "+ SAVE LOCATION" });
      const saveBox = await save.boundingBox();
      const map = await page.locator(".map-wrap").boundingBox();
      assert.ok(saveBox.width / map.width >= 0.94 && saveBox.width / map.width <= 0.96);
      assert.equal(saveBox.height, saveHeight);
      await expect(save).toHaveCSS("font-weight", "800");
      assert.ok(parseFloat(await save.evaluate(el => getComputedStyle(el).fontSize)) >= 20);
      await expect(page.locator("#mapStatus")).toBeVisible();
      for (const selector of [".masthead", "#liveToggle", ".map-tools", "#mapStatus", ".leaflet-control-attribution", ".nearest-card"]) {
        const box = await page.locator(selector).boundingBox();
        assert.ok(box && !overlaps(saveBox, box), `Save Location overlaps ${selector}`);
      }
      assert.ok(saveBox.y + saveBox.height < map.y + map.height);

      const choose = page.getByRole("button", { name: "Choose Another Pin" });
      const dialog = page.getByRole("dialog", { name: "Saved pins" });
      const close = dialog.getByRole("button", { name: "Close saved pins" });
      await choose.tap();
      await expect(dialog.locator("#pinList li")).toHaveCount(80);
      await expect(close).toHaveCount(2);
      await close.first().tap();
      await expect(dialog).toBeHidden();
      assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), saved);

      await choose.tap();
      await expect(dialog.locator(":scope > :last-child")).toHaveAccessibleName("Close saved pins");
      assert.ok(await dialog.evaluate(el => el.scrollHeight > el.clientHeight));
      const bottom = close.last();
      await bottom.scrollIntoViewIfNeeded();
      await expect(bottom).toBeInViewport({ ratio: 1 });
      const target = await bottom.boundingBox();
      assert.ok(target.width >= 44 && target.height >= 44);
      await bottom.tap();
      await expect(dialog).toBeHidden();
      await expect(choose).toBeFocused();
      assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), saved);
    });
  }
});
