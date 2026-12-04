// With Playwright installed, run: node --test tests/interface.playwright.cjs
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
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

async function appPage(t, browser, device, stored) {
  const context = await browser.newContext({ ...device, serviceWorkers: "block" });
  t.after(() => context.close());
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    const asset = url.origin === "http://localhost" && assets[url.pathname];
    if (!asset) return route.abort();
    const [path, contentType] = asset;
    return route.fulfill({ path: join(__dirname, "..", path), contentType });
  });
  await context.addInitScript(({ key, stored }) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem(key, stored);
      sessionStorage.setItem("seeded", "true");
    }
  }, { key: storageKey, stored });
  return context.newPage();
}

function launchBrowser() {
  return chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
}

test("Stage 1 interface on mobile viewports", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());

  for (const [name, device, saveHeight] of sizes) {
    await t.test(name, async t => {
      const page = await appPage(t, browser, device, saved);
      await page.goto("http://localhost/");

      const providers = page.locator("#providers button");
      await expect(providers).toHaveText(["Waze", "Google Maps", "Apple Maps"]);
      await expect(providers.nth(0)).toHaveAttribute("aria-pressed", "true");
      await expect(providers.nth(1)).toHaveAttribute("aria-pressed", "false");
      await expect(providers.nth(2)).toHaveAttribute("aria-pressed", "false");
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
      const exportButton = dialog.getByRole("button", { name: "Export Saved Locations" });
      await exportButton.tap();
      const exports = page.getByRole("dialog", { name: "Export Saved Locations" });
      await expect(exports.getByRole("button")).toHaveCount(5);
      for (const format of ["KML", "GPX", "CSV", "JSON"]) {
        const button = exports.getByRole("button", { name: new RegExp(`^${format}`) });
        await expect(button).toBeInViewport({ ratio: 1 });
        assert.ok((await button.boundingBox()).height >= 44);
      }
      await exports.getByRole("button", { name: "Close export options" }).tap();
      await expect(exports).toBeHidden();
      await expect(exportButton).toBeFocused();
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

      await page.getByRole("button", { name: "Settings" }).tap();
      const visibility = page.getByRole("switch", { name: "Show All Saved Pins" });
      await expect(visibility).toBeInViewport({ ratio: 1 });
      await expect(visibility).toHaveAttribute("aria-checked", "false");
      assert.ok((await visibility.boundingBox()).height >= 44);
    });
  }
});

const locations = {
  pins: [
    { number: 7, lat: 51.5074123456789, lng: -0.1278123456789, name: 'Café & <庭> "Gate"\nLevel 2 🚀', postcode: "SW1A 1AA", area: "West & Central" },
    { number: 9, lat: 51.5174123456789, lng: -0.1378123456789, name: '=HYPERLINK("x","y")', postcode: "+123", area: "  @test" },
    { number: 11, lat: 1.25e-9, lng: 180 }
  ],
  nextNumber: 22
};
const rawLocations = JSON.stringify(locations, null, 2) + "\n";
const storedData = page => page.evaluate(key => localStorage.getItem(key), storageKey);
const openSaved = page => page.getByRole("button", { name: "Choose Another Pin" }).tap();

async function openExports(page) {
  await openSaved(page);
  await page.getByRole("button", { name: "Export Saved Locations" }).tap();
  return page.getByRole("dialog", { name: "Export Saved Locations" });
}

test("Export files include hidden pins and preserve saved data", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await appPage(t, browser, devices["iPhone 13"], rawLocations);
  await page.addInitScript(() => {
    window.shared = [];
    window.shareMode = "native";
    Object.defineProperties(navigator, {
      canShare: { value: ({ files }) => Boolean(files.length && window.shareMode !== "unsupported") },
      share: { value: async ({ files: [file] }) => {
        if (window.shareMode === "cancel") throw new DOMException("Cancelled", "AbortError");
        if (window.shareMode === "reject") throw new DOMException("Unavailable", "NotAllowedError");
        window.shared.push({
          name: file.name, type: file.type, active: navigator.userActivation.isActive,
          text: await file.text(), prefix: [...new Uint8Array(await file.slice(0, 3).arrayBuffer())]
        });
      } }
    });
  });
  await page.goto("http://localhost/");
  await expect(page.locator(".pin-icon, .destination-icon")).toHaveCount(0);
  const dialog = await openExports(page);
  const status = dialog.getByRole("status");
  const formatButton = format => dialog.getByRole("button", { name: new RegExp(`^${format}`) });
  for (const format of ["KML", "GPX", "CSV", "JSON", "JSON"]) {
    await formatButton(format).tap();
    await expect(status).toHaveText("Export shared.");
    assert.equal(await storedData(page), rawLocations);
  }
  const files = await page.evaluate(() => window.shared);
  const [kml, gpx, csv, json] = files;
  assert.equal(files.length, 5);
  assert.equal(new Set(files.map(file => file.name)).size, 5);
  assert.deepEqual(files.map(file => file.type), [
    "application/vnd.google-earth.kml+xml", "application/gpx+xml", "text/csv;charset=utf-8", "application/json", "application/json"
  ]);
  for (const [index, extension] of ["kml", "gpx", "csv", "json", "json"].entries()) {
    assert.match(files[index].name, /^ZaHiD-Tech-(?:backup|locations)-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[\da-f-]{36}\.[a-z]+$/);
    assert.ok(files[index].name.endsWith(`.${extension}`));
    assert.equal(files[index].active, true);
  }

  const xml = await page.evaluate(({ kml, gpx }) => {
    const parse = file => new DOMParser().parseFromString(file.text, "application/xml");
    const kmlDoc = parse(kml);
    const gpxDoc = parse(gpx);
    return {
      errors: [kmlDoc, gpxDoc].map(doc => doc.querySelector("parsererror")?.textContent ?? null),
      namespaces: [kmlDoc, gpxDoc].map(doc => doc.documentElement.namespaceURI),
      gpxVersion: gpxDoc.documentElement.getAttribute("version"),
      placemarks: [...kmlDoc.querySelectorAll("Placemark")].map(p => ({
        coordinates: p.querySelector("coordinates").textContent,
        name: p.querySelector("name").textContent,
        fields: Object.fromEntries([...p.querySelectorAll("Data")].map(field => [field.getAttribute("name"), field.textContent]))
      })),
      waypoints: [...gpxDoc.querySelectorAll("wpt")].map(p => ({
        lat: p.getAttribute("lat"), lon: p.getAttribute("lon"), name: p.querySelector("name").textContent,
        fields: Object.fromEntries([...p.querySelector("extensions").children].map(field => [field.localName, field.textContent]))
      }))
    };
  }, { kml, gpx });
  assert.deepEqual(xml.errors, [null, null]);
  assert.deepEqual(xml.namespaces, ["http://www.opengis.net/kml/2.2", "http://www.topografix.com/GPX/1/1"]);
  assert.equal(xml.gpxVersion, "1.1");
  assert.deepEqual(xml.placemarks.map(p => p.fields["Pin Number"]), ["7", "9", "11"]);
  assert.equal(xml.placemarks[0].coordinates, "-0.1278123456789,51.5074123456789");
  assert.equal(xml.placemarks[2].coordinates, "180,0.00000000125");
  assert.deepEqual(xml.placemarks[0].fields, {
    "Pin Number": "7", "Custom Name": locations.pins[0].name, Postcode: "SW1A 1AA", Area: "West & Central"
  });
  assert.equal(xml.placemarks[0].name, locations.pins[0].name);
  assert.match(kml.text, /&amp; &lt;庭&gt; &quot;Gate&quot;/);
  assert.deepEqual(xml.waypoints.map(p => p.fields.pinNumber), ["7", "9", "11"]);
  assert.deepEqual(xml.waypoints[0], {
    lat: "51.5074123456789", lon: "-0.1278123456789", name: locations.pins[0].name,
    fields: { pinNumber: "7", postcode: "SW1A 1AA", area: "West & Central" }
  });
  assert.deepEqual(xml.waypoints[2], {
    lat: "0.00000000125", lon: "-180", name: "Pin 11", fields: { pinNumber: "11", originalLongitude: "180" }
  });
  assert.match(gpx.text, /&amp; &lt;庭&gt; &quot;Gate&quot;/);
  assert.deepEqual(csv.prefix, [0xef, 0xbb, 0xbf]);
  assert.equal(csv.text, [
    "Pin Number,Custom Name,Latitude,Longitude,Postcode,Area",
    '7,"Café & <庭> ""Gate""\nLevel 2 🚀",51.5074123456789,-0.1278123456789,"SW1A 1AA","West & Central"',
    `9,"'=HYPERLINK(""x"",""y"")",51.5174123456789,-0.1378123456789,"'+123","'  @test"`,
    '11,"",0.00000000125,180,"",""',
    ""
  ].join("\r\n"));
  const backup = {
    format: "zahid-tech-saved-locations", version: 1,
    pins: locations.pins, nextNumber: 22
  };
  assert.deepEqual(JSON.parse(json.text), backup);

  await page.evaluate(() => { window.shareMode = "cancel"; });
  let cancelledDownloads = 0;
  const onDownload = () => { cancelledDownloads++; };
  page.on("download", onDownload);
  await formatButton("CSV").tap();
  await expect(status).toHaveText("");
  assert.equal(cancelledDownloads, 0);
  page.off("download", onDownload);
  for (const mode of ["unsupported", "reject"]) {
    await page.evaluate(mode => { window.shareMode = mode; }, mode);
    const [download] = await Promise.all([page.waitForEvent("download"), formatButton("CSV").tap()]);
    assert.match(download.suggestedFilename(), /\.csv$/);
    assert.deepEqual(await readFile(await download.path()), Buffer.from("\uFEFF" + csv.text));
    await expect(status).toHaveText("Export download started.");
  }
  assert.equal(await storedData(page), rawLocations);

  await dialog.getByRole("button", { name: "Close export options" }).tap();
  page.once("dialog", confirmation => confirmation.accept());
  await page.locator("#restoreFile").setInputFiles({
    name: json.name, mimeType: json.type, buffer: Buffer.from(json.text)
  });
  await expect(page.locator("#backupRestoreStatus")).toHaveText("Restored 3 saved locations.");
  assert.deepEqual(JSON.parse(await storedData(page)), { pins: backup.pins, nextNumber: 22 });
});

test("An empty or unreadable store is reported without sharing a file", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const raw = '{ "pins": [], "nextNumber": 4 }';
  const page = await appPage(t, browser, devices["Pixel 7"], raw);
  await page.goto("http://localhost/");
  const dialog = await openExports(page);
  await expect(dialog.getByRole("status")).toHaveText("There are no saved locations to export.");
  await dialog.getByRole("button", { name: /^JSON/ }).tap();
  await expect(dialog.getByRole("status")).toHaveText("There are no saved locations to export.");
  assert.equal(await storedData(page), raw);
  // Also exercise a store that becomes unreadable after the dialog opens.
  await page.evaluate(key => localStorage.setItem(key, "{invalid"), storageKey);
  await dialog.getByRole("button", { name: /^KML/ }).tap();
  await expect(dialog.getByRole("status")).toHaveText("Could not export saved locations. Try again.");
  assert.equal(await storedData(page), "{invalid");
});

async function mockGps(page) {
  await page.addInitScript(() => {
    let watcher;
    let fail;
    let latest;
    const watchers = [];
    const fix = point => ({
      coords: { latitude: point.lat, longitude: point.lng, accuracy: 9 }, timestamp: Date.now()
    });
    Object.defineProperty(navigator, "geolocation", { value: {
      watchPosition(callback, onError, options) {
        watchers.push({ callback, options });
        watcher = callback;
        fail = onError;
        return watchers.length;
      },
      clearWatch(id) {
        if (watcher === watchers[id - 1]?.callback) watcher = undefined;
      },
      getCurrentPosition(callback) { callback(fix(latest)); }
    } });
    window.sendFix = point => { latest = point; watcher(fix(point)); };
    window.sendGpsError = () => fail({ code: 2 });
    window.gpsWatches = watchers;
    window.sendWatchFix = (id, point, timestamp = Date.now()) =>
      watchers[id - 1].callback({ ...fix(point), timestamp });
  });
}

test("GPS, visibility, manual selection and map fitting stay in sync", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await appPage(t, browser, devices["Pixel 7"], rawLocations);
  await mockGps(page);
  await page.goto("http://localhost/");
  const blue = page.locator(".pin-icon");
  const pink = page.locator(".destination-dot");
  const red = page.locator(".gps-dot");
  const label = page.locator(".destination-label");
  const panel = page.locator("#pinName");
  const fit = page.locator("#fitDestination");
  const [first, second] = locations.pins;
  const sendFix = point => page.evaluate(point => window.sendFix(point), point);
  const navigateTo = point => "https://www.google.com/maps/dir/?api=1&destination=" +
    encodeURIComponent(`${point.lat},${point.lng}`) + "&travelmode=driving";
  const navigate = page.locator("#navigate");
  const providers = page.locator("#providers button");
  const pointsInMap = () => page.evaluate(() => map.getBounds().contains(gpsDot.getLatLng()) &&
    map.getBounds().contains(destinationMarker.getLatLng()));

  await expect(page.locator(".pin-icon, .destination-icon, .gps-dot")).toHaveCount(0);
  await expect(panel).toHaveText("Pins saved");
  await expect(page.locator("#navigate")).toHaveAttribute("aria-disabled", "true");
  await sendFix(first);
  await expect(red).toHaveAttribute("fill", "#FF0000");
  await expect(pink).toHaveText("7");
  await expect(pink).toHaveCSS("background-color", "rgb(255, 20, 147)");
  await expect(label).toHaveText("NEAREST PIN");
  await expect(panel).toHaveText("Pin 7 (SW1A 1AA)");
  await expect(blue).toHaveCount(0);
  const firstPoint = encodeURIComponent(`${first.lat},${first.lng}`);
  const waze = `https://www.waze.com/ul?ll=${firstPoint}&navigate=yes`;
  const apple = `https://maps.apple.com/?daddr=${firstPoint}&dirflg=d`;
  await expect(providers.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(navigate).toHaveAttribute("href", waze);
  assert.equal(await pointsInMap(), true);
  const pinkBox = await pink.boundingBox();
  const redBox = await red.boundingBox();
  assert.equal(overlaps(pinkBox, redBox), false, "Coincident pins should both be visible");
  for (const marker of [red, pink, label]) {
    for (const control of [".masthead", "#liveToggle", ".map-tools", "#saveBtn"]) {
      assert.equal(overlaps(await marker.boundingBox(), await page.locator(control).boundingBox()), false);
    }
  }

  await page.evaluate(() => map.setView([40, -1], 8, { animate: false }));
  const center = () => page.evaluate(() => ({ center: map.getCenter(), zoom: map.getZoom() }));
  const panned = await center();
  await sendFix(second);
  await expect(panel).toHaveText("Pin 9 (+123)");
  await expect(pink).toHaveText("9");
  assert.deepEqual(await center(), panned);
  await fit.tap();
  assert.equal(await pointsInMap(), true);

  const settings = page.getByRole("button", { name: "Settings" });
  const all = page.getByRole("switch", { name: "Show All Saved Pins" });
  const closeSettings = page.getByRole("button", { name: "Close settings" });
  const savedDialog = page.getByRole("dialog", { name: "Saved pins" });
  const showAll = savedDialog.getByRole("button", { name: "Show All on Map" });
  const hideOthers = savedDialog.getByRole("button", { name: "Hide All Other Pins" });

  await openSaved(page);
  await showAll.tap();
  await expect(savedDialog).toBeHidden();
  await expect(blue).toHaveCount(2);
  await expect(pink).toHaveText("9");
  assert.equal(await storedData(page), rawLocations);
  await settings.tap();
  await expect(all).toHaveAttribute("aria-checked", "true");
  await closeSettings.tap();

  await page.evaluate(() => map.stop().setView([40, -1], 8, { animate: false }));
  assert.equal(await pointsInMap(), false);
  await openSaved(page);
  await hideOthers.tap();
  await expect(savedDialog).toBeHidden();
  await expect(blue).toHaveCount(0);
  await expect(pink).toHaveText("9");
  await expect(red).toHaveCount(1);
  assert.equal(await pointsInMap(), true);
  assert.equal(await storedData(page), rawLocations);

  await settings.tap();
  await expect(all).toHaveAttribute("aria-checked", "false");
  await all.tap();
  await expect(all).toHaveAttribute("aria-checked", "true");
  await closeSettings.tap();
  await expect(blue).toHaveCount(2);
  await expect(pink).toHaveText("9");
  assert.equal(await storedData(page), rawLocations);
  await openSaved(page);
  await expect(hideOthers).toBeVisible();
  await savedDialog.getByRole("button", { name: "Close saved pins" }).first().tap();
  await page.reload();
  await expect(blue).toHaveCount(3);
  await expect(pink).toHaveCount(0);
  await sendFix(second);
  await expect(blue).toHaveCount(2);
  await settings.tap();
  await expect(all).toHaveAttribute("aria-checked", "true");
  await all.tap();
  await closeSettings.tap();
  await expect(blue).toHaveCount(0);
  assert.equal(await storedData(page), rawLocations);

  // Repeat the list-toggle cycle after switching Settings off.
  await openSaved(page);
  await showAll.tap();
  await expect(savedDialog).toBeHidden();
  await expect(blue).toHaveCount(2);
  await openSaved(page);
  await hideOthers.tap();
  await expect(savedDialog).toBeHidden();
  await expect(blue).toHaveCount(0);
  assert.equal(await storedData(page), rawLocations);

  await openSaved(page);
  await page.locator(".pin-choice").first().tap();
  await expect(label).toHaveText("SELECTED PIN");
  await expect(pink).toHaveText("7");
  await expect(panel).toHaveText("Pin 7 (SW1A 1AA)");
  await expect(navigate).toHaveAttribute("href", waze);
  for (const [index, url] of [[1, navigateTo(first)], [2, apple], [0, waze], [1, navigateTo(first)]]) {
    await providers.nth(index).tap();
    await expect(page.locator('#providers [aria-pressed="true"]')).toHaveCount(1);
    await expect(providers.nth(index)).toHaveAttribute("aria-pressed", "true");
    await expect(navigate).toHaveAttribute("href", url);
  }
  await openSaved(page);
  await showAll.tap();
  await expect(blue).toHaveCount(2);
  await expect(label).toHaveText("SELECTED PIN");
  await openSaved(page);
  await hideOthers.tap();
  await expect(blue).toHaveCount(0);
  await expect(pink).toHaveText("7");
  assert.equal(await pointsInMap(), true);
  assert.equal(await storedData(page), rawLocations);
  assert.equal(await pointsInMap(), true);
  await sendFix(second);
  await expect(pink).toHaveText("7");
  await openSaved(page);
  await page.getByRole("button", { name: "Use nearest automatically" }).tap();
  await expect(label).toHaveText("NEAREST PIN");
  await expect(pink).toHaveText("9");
  await expect(page.locator("#navigate")).toHaveAttribute("href", navigateTo(second));

  await page.evaluate(() => window.sendGpsError());
  await expect(red).toHaveCount(0);
  await expect(pink).toHaveCount(0);
  await expect(panel).toHaveText("Pins saved");
  await openSaved(page);
  await page.locator(".pin-choice").first().tap();
  await expect(label).toHaveText("SELECTED PIN");
  await expect(pink).toHaveText("7");
  await expect(red).toHaveCount(0);
  await openSaved(page);
  await page.getByRole("button", { name: "Use nearest automatically" }).tap();
  await expect(pink).toHaveCount(0);
  assert.equal(await storedData(page), rawLocations);

  const newFix = { lat: 51.5274123456789, lng: -0.1478123456789 };
  await sendFix(newFix);
  await page.getByRole("button", { name: "+ SAVE LOCATION" }).tap();
  await expect(pink).toHaveText("22");
  assert.deepEqual(JSON.parse(await storedData(page)), {
    pins: [...locations.pins, { ...newFix, number: 22 }], nextNumber: 23
  });
  await openSaved(page);
  page.once("dialog", confirmation => confirmation.accept());
  await page.getByRole("button", { name: "Delete Pin 22" }).tap();
  await expect(page.getByRole("button", { name: "Delete Pin 22" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close saved pins" }).first().tap();
  await expect(pink).toHaveText("9");
  assert.deepEqual(JSON.parse(await storedData(page)), { pins: locations.pins, nextNumber: 23 });
});

test("fresh GPS centres once per foreground visit while distant pins stay available", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await appPage(t, browser, devices["Pixel 7"], rawLocations);
  await mockGps(page);
  await page.goto("http://localhost/");
  const point = { lat: 55.95, lng: -3.19 };
  const nextPoint = { lat: 55.96, lng: -3.18 };
  const pink = page.locator(".destination-dot");
  const red = page.locator(".gps-dot");
  const zoom = () => page.evaluate(() => map.getZoom());
  const setVisibility = visible => page.evaluate(visible => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: visible ? "visible" : "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visible);
  const pageEvent = name => page.evaluate(name => {
    window.dispatchEvent(new PageTransitionEvent(name, { persisted: true }));
  }, name);

  const verifyVisit = async (watchCount, expectedZoom) => {
    assert.equal(await page.evaluate(() => window.gpsWatches.length), watchCount);
    assert.equal(await page.evaluate(() => window.gpsWatches.at(-1).options.maximumAge), 0);
    await page.evaluate(({ point, watchCount }) => {
      if (watchCount > 1) window.sendWatchFix(watchCount - 1, point);
      window.sendWatchFix(watchCount, point, Date.now() - 60_000);
    }, { point, watchCount });
    await expect(red).toHaveCount(0);
    await page.evaluate(point => window.sendFix(point), point);
    await expect(red).toHaveCount(1);
    assert.deepEqual(await page.evaluate(() => {
      const { lat, lng } = gpsDot.getLatLng();
      const offset = map.latLngToContainerPoint(gpsDot.getLatLng()).distanceTo(map.getSize().divideBy(2));
      return { lat, lng, zoom: map.getZoom(), gpsCentred: offset <= 1,
        destinationVisible: map.getBounds().contains(destinationMarker.getLatLng()) };
    }), { ...point, zoom: expectedZoom, gpsCentred: true, destinationVisible: false });
    await expect(pink).toHaveText("9");
    await expect(page.locator("#navigate")).toHaveAttribute("aria-disabled", "false");
    assert.equal(await storedData(page), rawLocations);
  };

  await verifyVisit(1, await zoom());
  const initialZoom = await zoom();
  await page.locator("#zoomIn").tap();
  assert.equal(await zoom(), initialZoom + 1);
  await page.locator("#zoomOut").tap();
  assert.equal(await zoom(), initialZoom);
  await page.locator("#zoomIn").tap();
  const changedZoom = await zoom();
  const panned = await page.evaluate(() => {
    map.panBy([60, 30], { animate: false });
    return map.getCenter();
  });
  await page.evaluate(point => window.sendFix(point), nextPoint);
  assert.deepEqual(await page.evaluate(() => map.getCenter()), panned);
  assert.equal(await zoom(), changedZoom);
  assert.deepEqual(await page.evaluate(() => gpsDot.getLatLng()), nextPoint);

  await setVisibility(false);
  await setVisibility(true);
  await pageEvent("pageshow");
  await verifyVisit(2, changedZoom);

  await setVisibility(false);
  await pageEvent("pagehide");
  await setVisibility(true);
  await pageEvent("pageshow");
  await verifyVisit(3, changedZoom);

  await page.locator("#fitDestination").tap();
  assert.equal(await page.evaluate(() => map.getBounds().contains(gpsDot.getLatLng()) &&
    map.getBounds().contains(destinationMarker.getLatLng())), true);

  await page.locator("#liveToggle").tap();
  await setVisibility(false);
  await setVisibility(true);
  await pageEvent("pageshow");
  assert.equal(await page.evaluate(() => window.gpsWatches.length), 3);
  await expect(red).toHaveCount(0);
  await page.evaluate(zoom => map.setZoom(zoom, { animate: false }), changedZoom);
  await page.locator("#liveToggle").tap();
  await verifyVisit(4, changedZoom);
});

const ukPin = { number: 1, lat: 51.510123456789, lng: -0.5950123456789, name: "Original name" };
function postcodeResponse(postcode = "SL1 3QX", bua = "Slough") {
  return { status: 200, result: [{ postcode, bua, admin_district: "Slough", country: "England", distance: 23 }] };
}
async function openPostcodeSettings(page) {
  await page.getByRole("button", { name: "Settings", exact: true }).tap();
  await page.getByRole("button", { name: "Postcode lookup", exact: true }).tap();
}
async function closePostcodeSettings(page) {
  await page.getByRole("button", { name: "Close postcode lookup settings" }).tap();
  await page.getByRole("button", { name: "Close settings", exact: true }).tap();
}
async function trackedPostcodes(page) {
  const calls = [];
  await page.route("https://api.postcodes.io/**", route => { calls.push(route); });
  return calls;
}
const readPins = async page => JSON.parse(await storedData(page)).pins;
const fixAt = (page, point) => page.evaluate(pin => window.sendFix(pin), point);

test("Consent enables paced lookups and new saves and edits complete during a request", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await appPage(t, browser, { ...devices["iPhone 13"], viewport: { width: 320, height: 568 } },
    JSON.stringify({ pins: [ukPin], nextNumber: 2 }));
  await mockGps(page);
  const calls = await trackedPostcodes(page);
  await page.goto("http://localhost/");
  await fixAt(page, ukPin);
  await openPostcodeSettings(page);
  await expect(page.getByRole("dialog", { name: "Postcode lookup" })).toContainText("GPS coordinates of saved pins to Postcodes.io");
  assert.equal(calls.length, 0);
  await page.getByRole("button", { name: "Enable postcode lookup" }).tap();
  await expect.poll(() => calls.length).toBe(1);
  const firstQuery = new URL(calls[0].request().url()).searchParams;
  assert.equal(firstQuery.get("lat"), String(ukPin.lat));
  assert.equal(firstQuery.get("lon"), String(ukPin.lng));
  assert.equal(firstQuery.get("radius"), "100");
  assert.equal(firstQuery.get("limit"), "1");
  assert.deepEqual([...firstQuery.keys()], ["lat", "lon", "limit", "radius", "filter"]);
  await closePostcodeSettings(page);
  await expect(page.locator("#pinLookupState")).toHaveText("Looking up postcode and area…");

  const second = { lat: 51.500987654321, lng: -0.59987654321 };
  await fixAt(page, second);
  await page.getByRole("button", { name: "+ SAVE LOCATION" }).tap();
  await expect(page.locator("#message")).toHaveText("Saved as Pin 2.");
  assert.equal(calls.length, 1);
  assert.deepEqual((await readPins(page))[1], { ...second, number: 2 });
  await openSaved(page);
  await page.getByRole("button", { name: "Edit Name for Pin 1" }).tap();
  const longName = "My custom place " + "withoutspaces".repeat(9);
  await page.getByRole("textbox", { name: "Custom name" }).fill(longName);
  await page.getByRole("button", { name: "Save name" }).tap();
  const area = "Royal Borough of Windsor and Maidenhead " + "LongNeighbourhood".repeat(5);
  await calls[0].fulfill({ json: postcodeResponse("SL1 3QX", area) });
  await expect(page.locator(".pin-choice").first().locator(".pin-label")).toHaveText("Pin 1 (SL1 3QX)");
  await expect(page.locator(".pin-choice").first().locator(".pin-area")).toHaveText(area);
  await expect(page.locator(".pin-choice").first().locator(".pin-custom")).toHaveText(longName);
  await expect.poll(() => calls.length).toBe(2);
  await calls[1].fulfill({ json: postcodeResponse("SL1 1XY", null) });
  await expect(page.locator(".pin-choice").nth(1).locator(".pin-area")).toHaveText("Slough");

  const dialog = page.locator("#savedDialog");
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.locator(".pin-choice").first().tap();
  await expect(page.locator("#pinName")).toHaveText("Pin 1 (SL1 3QX)");
  await expect(page.locator("#pinArea")).toHaveText(area);
  await expect(page.locator("#pinCustom")).toHaveText(longName);
  await expect(page.locator("#pinLookupState")).toHaveText("Approximate postcode");
  assert.equal(await page.locator(".nearest-card").evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.deepEqual((await readPins(page)).map(({ postcodeLookup, ...pin }) => pin), [
    { ...ukPin, name: longName, postcode: "SL1 3QX", area },
    { ...second, number: 2, postcode: "SL1 1XY", area: "Slough" }
  ]);
  await page.reload();
  await openSaved(page);
  await expect(page.locator(".pin-choice").first().locator(".pin-area")).toHaveText(area);
  assert.equal(calls.length, 2);
});

test("Offline lookup resumes with bounded backoff and skips unsupported locations", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const foreign = { number: 2, lat: -33.8651, lng: 151.21, name: "Sydney" };
  const page = await appPage(t, browser, devices["Pixel 7"], JSON.stringify({ pins: [ukPin, foreign], nextNumber: 3 }));
  await page.addInitScript(() => {
    let online = false;
    Object.defineProperty(navigator, "onLine", { get: () => online });
    window.reconnect = () => { online = true; window.dispatchEvent(new Event("online")); };
  });
  await page.clock.install();
  const calls = await trackedPostcodes(page);
  await page.goto("http://localhost/");
  await openPostcodeSettings(page);
  await page.getByRole("button", { name: "Enable postcode lookup" }).tap();
  await expect(page.locator("#postcodeStatus")).toContainText("Offline");
  await closePostcodeSettings(page);
  assert.equal(calls.length, 0);
  await openSaved(page);
  await expect(page.locator(".pin-choice").first()).toContainText("Postcode unavailable");
  await expect(page.locator(".pin-choice").nth(1)).toContainText("Sydney");
  await page.evaluate(() => window.reconnect());
  await expect.poll(() => calls.length).toBe(1);
  await calls[0].fulfill({ status: 503, body: "Unavailable" });
  await expect(page.locator(".pin-choice").first()).toContainText("Postcode unavailable");
  await page.clock.fastForward(10000);
  assert.equal(calls.length, 1);
  await page.clock.fastForward(6000);
  await expect.poll(() => calls.length).toBe(2);
  await calls[1].fulfill({ json: { status: 200, result: null } });
  await expect.poll(async () => (await readPins(page))[0].postcodeLookup?.done).toBe(true);
  await page.clock.fastForward(180000);
  assert.equal(calls.length, 2);
  assert.deepEqual((await readPins(page))[1], foreign);
  await page.reload();
  await page.evaluate(() => window.reconnect());
  await page.clock.fastForward(5000);
  assert.equal(calls.length, 2);
});

test("A delayed result cannot update a deleted pin or a pin that reuses its number and coordinates", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await appPage(t, browser, devices["Pixel 7"], JSON.stringify({ pins: [ukPin], nextNumber: 2 }));
  await mockGps(page);
  const calls = await trackedPostcodes(page);
  await page.goto("http://localhost/");
  await openPostcodeSettings(page);
  await page.getByRole("button", { name: "Enable postcode lookup" }).tap();
  await expect.poll(() => calls.length).toBe(1);
  await closePostcodeSettings(page);
  await openSaved(page);
  page.once("dialog", confirmation => confirmation.accept());
  await page.getByRole("button", { name: "Delete Pin 1" }).tap();
  await expect.poll(() => readPins(page)).toEqual([]);
  page.once("dialog", confirmation => confirmation.accept());
  await page.getByRole("button", { name: "Reset Pin Numbering" }).tap();
  await expect(page.locator("#resetNumberingStatus")).toContainText("Pin numbering reset");
  await page.getByRole("button", { name: "Close saved pins" }).first().tap();
  await fixAt(page, ukPin);
  await page.getByRole("button", { name: "+ SAVE LOCATION" }).tap();
  await expect(page.locator("#message")).toHaveText("Saved as Pin 1.");
  await calls[0].fulfill({ json: postcodeResponse("SL1 9ZZ", "Stale response") });
  await expect.poll(() => calls.length).toBe(2);
  const [reused] = await readPins(page);
  assert.equal(reused.postcode, undefined);
  assert.equal(reused.area, undefined);
  await calls[1].fulfill({ json: postcodeResponse() });
  await expect(page.locator("#pinName")).toHaveText("Pin 1 (SL1 3QX)");
  const [{ postcodeLookup, ...updated }] = await readPins(page);
  assert.deepEqual(updated, { number: 1, lat: ukPin.lat, lng: ukPin.lng, postcode: "SL1 3QX", area: "Slough" });
});

test("Large collections pause after ten spaced requests and respect a provider throttle response", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const pins = Array.from({ length: 11 }, (_, index) => ({
    ...ukPin, number: index + 1, lat: ukPin.lat + index / 1000
  }));
  const page = await appPage(t, browser, devices["Pixel 7"], JSON.stringify({ pins, nextNumber: 12 }));
  await page.clock.install();
  const calls = await trackedPostcodes(page);
  await page.goto("http://localhost/");
  await openPostcodeSettings(page);
  await page.getByRole("button", { name: "Enable postcode lookup" }).tap();
  for (let index = 0; index < 10; index++) {
    await expect.poll(() => calls.length).toBe(index + 1);
    await calls[index].fulfill({ json: postcodeResponse() });
    await expect.poll(async () => (await readPins(page))[index].postcode).toBe("SL1 3QX");
    await page.clock.fastForward(900);
    assert.equal(calls.length, index + 1);
    await page.clock.fastForward(1200);
  }
  await expect(page.locator("#postcodeStatus")).toContainText("reached its limit");
  await page.clock.fastForward(30000);
  assert.equal(calls.length, 10);
  await page.getByRole("button", { name: "Continue looking up saved pins" }).tap();
  await expect.poll(() => calls.length).toBe(11);
  await calls[10].fulfill({
    status: 429,
    headers: { "Retry-After": "150", "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Retry-After" }
  });
  await expect.poll(async () => (await readPins(page))[10].postcodeLookup?.attempts).toBe(1);
  await page.clock.fastForward(120000);
  assert.equal(calls.length, 11);
  await page.clock.fastForward(31000);
  await expect.poll(() => calls.length).toBe(12);
  await page.getByRole("button", { name: "Turn off postcode lookup" }).tap();
  await expect(page.locator("#postcodeProgress")).toHaveText("");
  await page.clock.fastForward(300000);
  assert.equal(calls.length, 12);
  assert.equal((await readPins(page))[10].postcode, undefined);
});

test("The v14 worker updates while two v13 clients remain open and works offline", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  let release = 13;
  const legacyWorker = `
    const name = \`zahid-tech-shell-\${self.registration.scope}-v13\`;
    const index = new URL("./index.html", self.registration.scope);
    self.addEventListener("install", event => event.waitUntil(caches.open(name).then(cache => cache.add(index))));
    self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
    self.addEventListener("fetch", event => {
      if (event.request.mode === "navigate") event.respondWith(caches.open(name).then(cache => cache.match(index)));
    });
  `;
  const shellAssets = {
    ...assets,
    "/index.html": assets["/"],
    "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
    "/icon-192.png": ["icon-192.png", "image/png"],
    "/icon-512.png": ["icon-512.png", "image/png"],
    "/sw.js": ["sw.js", "text/javascript"]
  };
  const requested = new Set();
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    requested.add(url.pathname + url.search);
    const asset = shellAssets[url.pathname];
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    const [path, type] = asset;
    let body;
    if (release === 13 && path === "sw.js") body = legacyWorker;
    else if (release === 13 && path === "index.html") body = "<!doctype html><title>ZaHiD Tech v13 fixture</title>";
    else body = await readFile(join(__dirname, "..", path));
    response.writeHead(200, { "content-type": type, "cache-control": "max-age=600" }).end(body);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = `http://127.0.0.1:${server.address().port}/`;
  const context = await browser.newContext();
  await context.route("https://tile.openstreetmap.de/**", route => route.abort());
  const first = await context.newPage();
  await first.goto(origin);
  await first.evaluate(async ({ key, raw }) => {
    localStorage.setItem(key, raw);
    await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
  }, { key: storageKey, raw: rawLocations });
  await expect.poll(() => first.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const second = await context.newPage();
  await second.goto(origin);
  await expect(second).toHaveTitle("ZaHiD Tech v13 fixture");
  assert.deepEqual(await first.evaluate(() => caches.keys()), [`zahid-tech-shell-${origin}-v13`]);
  await second.evaluate(() => {
    window.updated = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { window.updated = true; }, { once: true });
  });

  release = 14;
  await first.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
  });
  await expect.poll(() => first.evaluate(() => caches.keys())).toEqual([`zahid-tech-shell-${origin}-v14`]);
  await expect.poll(() => second.evaluate(() => window.updated)).toBe(true);
  for (const path of Object.keys(shellAssets).filter(path => path !== "/" && path !== "/sw.js")) {
    assert.ok(requested.has(`${path}?shell=v14`), `Missing versioned shell request for ${path}`);
  }
  await expect(first).toHaveTitle("ZaHiD Tech v13 fixture");
  await expect(second).toHaveTitle("ZaHiD Tech v13 fixture");
  await context.setOffline(true);
  await second.reload();
  await expect(second.getByRole("heading", { name: "ZaHiD Tech", exact: true })).toBeVisible();
  await expect(second.getByRole("button", { name: "Choose Another Pin" })).toBeEnabled();
  assert.equal(await storedData(first), rawLocations);
  assert.equal(await storedData(second), rawLocations);
});
