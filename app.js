const DB_KEY = "zahid-tech-pins-v1";
const SHOW_ALL_KEY = "zahid-tech-show-all-pins";
const POSTCODE_CONSENT_KEY = "zahid-tech-postcode-lookup";
const POSTCODE_INTERVAL = 2000;
const POSTCODE_SESSION_SIZE = 10;
const POSTCODE_MAX_ATTEMPTS = 3;
const POSTCODE_RADIUS = 100;
const BACKUP_VERSION = 1;
const APP_SHARE_DATA = {
  title: "ZaHiD Tech — Pin & Find",
  text: "Save your favourite locations and navigate back easily with ZaHiD Tech!",
  url: "https://zahid-iyaz.github.io/ZaHiD-Tech/"
};
const GPS_OPTIONS = { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 };
const SAVE_MAX_AGE = 3000;
const SAVE_MAX_ACCURACY = 30;
const $ = id => document.getElementById(id);
const coordinates = point => [point.lat, point.lng];
const fromPosition = ({ coords }) => ({ lat: coords.latitude, lng: coords.longitude });

let saved = { pins: [], nextNumber: 1 };
let latestLiveFix;
let map, gpsDot, accuracyRing, here, watchId, activeNumber, noticeTimer;
let destinationMarker, destinationIconKey, destination;
let showAllPins = false;
let fittedInitialPair = false;
let live = true;
let recenterOnFix = true;
let pageHidden = false;
let foregroundVisit = 0;
let watchGeneration = 0;
let manualNumber = null;
let announcedNearest;
let provider = "waze";
const markers = new Map();
const pinRows = new Map();
const newPostcodePins = new Set();
let postcodeEnabled = false;
let postcodeBudget = POSTCODE_SESSION_SIZE;
let postcodeTimer, postcodeTask;
let postcodeLocking = false;
let nextPostcodeRequest = 0;

function message(text) {
  $("message").textContent = text;
}

function isValidPin({ lat, lng, number }) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    Number.isFinite(lng) && Math.abs(lng) <= 180 && Number.isSafeInteger(number) && number > 0;
}

function copyPostcodeFields(source, pin) {
  for (const field of ["postcode", "area"]) {
    if (typeof source?.[field] === "string") pin[field] = source[field];
  }
  return pin;
}

function readSaved() {
  const value = JSON.parse(localStorage.getItem(DB_KEY) ?? "null");
  if (value === null) return { pins: [], nextNumber: 1 };
  if (!Array.isArray(value.pins)) throw new Error("Invalid pin data.");

  const pins = value.pins
    .map(record => {
      const pin = { lat: record?.lat, lng: record?.lng, number: record?.number };
      if (typeof record?.name === "string" && record.name.trim()) pin.name = record.name;
      if (typeof record?.postcodeLookup?.id === "string") {
        pin.postcodeLookup = record.postcodeLookup;
      }
      return copyPostcodeFields(record, pin);
    })
    .filter(isValidPin);
  if (value.numberingReset === true) {
    const nextNumber = Number.isSafeInteger(value.nextNumber) && value.nextNumber > 0 ? value.nextNumber : 1;
    return { pins, nextNumber, numberingReset: true };
  }
  const minimumNext = pins.reduce((next, pin) => Math.max(next, pin.number + 1), 1);
  return { pins, nextNumber: Math.max(minimumNext, Number.isSafeInteger(value.nextNumber) ? value.nextNumber : 1) };
}

function refreshSaved() {
  try {
    saved = readSaved();
    if (!saved.pins.some(pin => pin.number === manualNumber)) manualNumber = null;
    render();
    if ($("savedDialog").open) renderList();
    schedulePostcodes();
  } catch {
    message("Saved pins could not be read from this device.");
  }
}

function writeSaved(next, resetSelection = false) {
  localStorage.setItem(DB_KEY, JSON.stringify(next));
  saved = next;
  for (const number of newPostcodePins) {
    if (resetSelection || !saved.pins.some(pin => pin.number === number)) newPostcodePins.delete(number);
  }
  if (resetSelection || !saved.pins.some(pin => pin.number === manualNumber)) manualNumber = null;
  render();
  if ($("savedDialog").open) renderList();
  schedulePostcodes();
}

function distance(a, b) {
  const rad = degrees => degrees * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function nearestPin(pins, point) {
  let nearest = null;
  let meters = Infinity;
  for (const pin of pins) {
    const candidate = distance(point, pin);
    if (candidate < meters) {
      nearest = pin;
      meters = candidate;
    }
  }
  return nearest;
}

function navigationUrl(point, app) {
  const encoded = encodeURIComponent(point);
  switch (app) {
    case "waze":
      return `https://www.waze.com/ul?ll=${encoded}&navigate=yes`;
    case "apple":
      return `https://maps.apple.com/?daddr=${encoded}&dirflg=d`;
    default:
      return `https://www.google.com/maps/dir/?api=1&destination=${encoded}&travelmode=driving`;
  }
}

function notifyNearest(pin) {
  clearTimeout(noticeTimer);
  $("notice").classList.toggle("visible", Boolean(pin));
  $("notice").textContent = pin ? `Pin ${pin.number} is now your nearest location` : "";
  if (pin) noticeTimer = setTimeout(() => {
    $("notice").classList.remove("visible");
    $("notice").textContent = "";
  }, 6500);
}

function render() {
  const manual = saved.pins.find(pin => pin.number === manualNumber);
  const nearest = !manual && here ? nearestPin(saved.pins, here) : null;
  destination = manual || nearest;
  const number = destination?.number;
  activeNumber = number;
  syncMarkers();
  if (map && here && destination && !fittedInitialPair) fitDestination();
  $("fitDestination").disabled = !map || (!here && !destination);
  $("fit").disabled = !map || (!showAllPins && !saved.pins.length);
  if (nearest?.number !== announcedNearest) {
    announcedNearest = nearest?.number;
    notifyNearest(nearest);
  }

  $("cardTitle").textContent = manual ? "Selected Saved Location" : "Nearest Saved Location";
  const paused = !live || !isForeground();
  $("liveBadge").textContent = here ? "LIVE" : paused ? "PAUSED" : "WAITING";
  $("liveBadge").classList.toggle("is-paused", !here);
  $("pinName").classList.toggle("is-empty", !destination);
  $("pinName").classList.toggle("has-postcode", Boolean(destination?.postcode?.trim()));
  if (destination) {
    renderPinDetails(destination, {
      label: $("pinName"), area: $("pinArea"), custom: $("pinCustom"), state: $("pinLookupState")
    });
  } else {
    $("pinName").textContent = saved.pins.length ? "Pins saved" : "No pins yet";
    for (const id of ["pinArea", "pinCustom", "pinLookupState"]) $(id).hidden = true;
  }
  const meters = destination && here ? distance(here, destination) : null;
  $("distance").textContent = meters !== null ? `${(meters / 1609.344).toFixed(1)} miles away`
    : !saved.pins.length ? "Save your location" : paused ? "Location paused" : "Locating…";
  $("metric").textContent = meters !== null ? `≈ ${(meters / 1000).toFixed(1)} km`
    : !saved.pins.length ? "Tap the save button" : paused ? "Turn on Live Location" : "Waiting for fresh GPS";
  $("navigateLabel").textContent = destination ? `Navigate to Pin ${number}` : "Navigate to Nearest Pin";
  $("navigate").setAttribute("aria-disabled", String(!destination));
  const navigate = $("navigate");
  const copy = $("copyDestination");
  copy.hidden = !destination;
  if (destination) {
    const point = coordinates(destination).join(",");
    navigate.href = navigationUrl(point, provider);
    copy.dataset.coordinates = point;
  } else {
    navigate.removeAttribute("href");
    delete copy.dataset.coordinates;
  }
}

function fitPins() {
  if (!map || !saved.pins.length) return;
  map.fitBounds(saved.pins.map(coordinates), { paddingTopLeft: [32, 145], paddingBottomRight: [65, 83], maxZoom: 16 });
}

function destinationDiameter(number) {
  return Math.max(42, String(number).length * 8 + 10);
}

function fitDestination() {
  if (!map) return;
  if (here && destination) {
    fittedInitialPair = true;
    const mapBox = $("map").getBoundingClientRect();
    const liveBox = $("liveToggle").getBoundingClientRect();
    const saveBox = $("saveBtn").getBoundingClientRect();
    const recenterBox = $("recenter").getBoundingClientRect();
    const radius = destinationDiameter(destination.number) / 2;
    const side = Math.max(55, radius + 8);
    const top = liveBox.bottom - mapBox.top + radius + 23;
    const bottom = mapBox.bottom - saveBox.top + radius + 8;
    const verticalScale = Math.min(1, (mapBox.height - 24) / (top + bottom));
    map.fitBounds([coordinates(here), coordinates(destination)], {
      paddingTopLeft: [side, top * verticalScale],
      paddingBottomRight: [Math.max(side, mapBox.right - recenterBox.left + radius + 4), bottom * verticalScale],
      maxZoom: 16,
      animate: false
    });
  } else if (here || destination) {
    map.setView(coordinates(here || destination), Math.max(map.getZoom(), 14), { animate: false });
  }
}

function showDestinationOnMap() {
  if (!map) return;
  fitDestination();
  $("map").scrollIntoView();
}

function initMap() {
  if (!window.L) {
    $("mapStatus").hidden = false;
    $("mapStatus").textContent = "Map unavailable. Reload when online.";
    for (const id of ["zoomIn", "zoomOut", "recenter"]) $(id).disabled = true;
    return;
  }
  map = L.map("map", { zoomControl: false }).setView([51.535, -0.29], 12);
  map.on("zoomend", separateOverlappingDots);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a>');
  L.tileLayer("https://tile.openstreetmap.de/{z}/{x}/{y}.png", {
    maxNativeZoom: 18,
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://tile.openstreetmap.de/">FOSSGIS</a>'
  }).on("tileerror", () => {
    $("mapStatus").hidden = false;
    $("mapStatus").textContent = "Map tiles unavailable.";
  }).on("tileload", () => { $("mapStatus").hidden = true; }).addTo(map);
}

function syncMarkers() {
  if (!map) return;
  const visible = showAllPins ? saved.pins.filter(pin => pin.number !== activeNumber) : [];
  const remaining = new Set(visible.map(pin => pin.number));
  for (const [number, marker] of markers) {
    if (remaining.has(number)) continue;
    marker.remove();
    markers.delete(number);
  }
  for (const pin of visible) {
    const label = `Pin ${pin.number}`;
    const existing = markers.get(pin.number);
    if (existing) {
      existing.setLatLng(coordinates(pin));
      continue;
    }
    const icon = L.divIcon({
      className: "pin-icon",
      html: `<div class="map-pin"><span>${pin.number}</span></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 36]
    });
    const marker = L.marker(coordinates(pin), { icon, title: label, alt: label })
      .addTo(map).on("click", () => selectPin(pin.number));
    markers.set(pin.number, marker);
  }

  if (!destination) {
    destinationMarker?.remove();
    destinationMarker = null;
    destinationIconKey = undefined;
    return;
  }
  const { number } = destination;
  const label = manualNumber === null ? "NEAREST PIN" : "SELECTED PIN";
  const title = `${label}: Pin ${number}`;
  const key = `${label}-${number}`;
  if (key !== destinationIconKey) {
    destinationMarker?.remove();
    const size = destinationDiameter(number);
    const icon = L.divIcon({
      className: "destination-icon",
      html: `<div class="destination-symbol"><span class="destination-label">${label}</span><span class="destination-dot">${number}</span></div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2]
    });
    destinationMarker = L.marker(coordinates(destination), { icon, title, alt: title, zIndexOffset: 500 })
      .addTo(map).on("click", () => selectPin(number));
    destinationIconKey = key;
  } else {
    destinationMarker.setLatLng(coordinates(destination));
  }
  separateOverlappingDots();
}

function separateOverlappingDots() {
  const icon = destinationMarker?.getElement();
  if (!icon || !destination) return;
  let offset = 0;
  if (here) {
    const delta = map.latLngToLayerPoint(coordinates(destination)).subtract(map.latLngToLayerPoint(coordinates(here)));
    const clearance = destinationDiameter(destination.number) / 2 + 13;
    if (Math.abs(delta.y) < clearance) {
      const needed = Math.sqrt(clearance ** 2 - delta.y ** 2) - Math.abs(delta.x);
      offset = Math.max(0, needed) * (delta.x < 0 ? -1 : 1);
    }
  }
  // Keep the geographic anchor and navigation coordinates intact when both points coincide.
  icon.style.setProperty("--dot-offset", `${offset}px`);
}

function selectPin(number) {
  manualNumber = number;
  render();
  showDestinationOnMap();
}

function updateGPS(position) {
  latestLiveFix = position;
  here = fromPosition(position);
  $("liveDetail").textContent = "Red dot follows you";
  $("liveLabel").textContent = "Live Location: ON";
  if (map) {
    const point = coordinates(here);
    const accuracy = Math.max(0, position.coords.accuracy || 0);
    if (!gpsDot) {
      accuracyRing = L.circle(point, { radius: accuracy, color: "#e32b37", weight: 1, opacity: .35, fillOpacity: .17, interactive: false }).addTo(map);
      gpsDot = L.circleMarker(point, { className: "gps-dot", radius: 9, color: "white", weight: 3, fillColor: "#FF0000", fillOpacity: 1, interactive: false }).addTo(map);
    } else {
      accuracyRing.setLatLng(point).setRadius(accuracy);
      gpsDot.setLatLng(point);
    }
  }
  const centerOnGPS = recenterOnFix;
  const hadInitialPair = fittedInitialPair;
  recenterOnFix = false;
  render();
  if (map && centerOnGPS) {
    if (!destination) map.setView(coordinates(here), 16, { animate: false });
    else if (hadInitialPair) fitDestination();
  }
}

function clearGPS() {
  latestLiveFix = undefined;
  here = null;
  gpsDot?.remove();
  accuracyRing?.remove();
  gpsDot = accuracyRing = null;
}

function gpsError(error) {
  if (error?.code === 1) return "Location access denied";
  if (error?.code === 2) return "Location unavailable";
  if (error?.code === 3) return "GPS timed out";
  return "GPS unavailable";
}

function isForeground() {
  return !pageHidden && document.visibilityState === "visible";
}

function stopTracking() {
  watchGeneration++;
  if (watchId !== undefined) navigator.geolocation.clearWatch(watchId);
  watchId = undefined;
  clearGPS();
}

function startTracking() {
  if (!live || !isForeground() || watchId !== undefined) return;
  const generation = ++watchGeneration;
  let lastTimestamp = Date.now();
  $("liveDetail").textContent = "Locating…";
  render();

  const failed = error => {
    if (generation !== watchGeneration || !isForeground()) return;
    clearGPS();
    if (error?.code === 1 || !navigator.geolocation) setLive(false);
    $("liveDetail").textContent = gpsError(error);
    render();
  };

  try {
    watchId = navigator.geolocation.watchPosition(position => {
      if (generation !== watchGeneration || !isForeground() ||
          !Number.isFinite(position.timestamp) || position.timestamp < lastTimestamp) return;
      lastTimestamp = position.timestamp;
      updateGPS(position);
    }, failed, GPS_OPTIONS);
  } catch (error) {
    failed(error);
  }
}

function setLive(enabled) {
  live = enabled;
  $("liveToggle").setAttribute("aria-checked", String(live));
  $("liveLabel").textContent = `Live Location: ${live ? "ON" : "OFF"}`;
  if (live) startTracking();
  else {
    stopTracking();
    $("liveDetail").textContent = "GPS tracking paused";
  }
  render();
}

function suspendTracking() {
  foregroundVisit++;
  stopTracking();
  if (live) $("liveDetail").textContent = "GPS tracking paused";
  if ($("saveBtn").disabled) message("");
  render();
}

document.addEventListener("visibilitychange", () => {
  if (isForeground()) startTracking();
  else suspendTracking();
});
window.addEventListener("pagehide", () => {
  pageHidden = true;
  suspendTracking();
});
window.addEventListener("pageshow", event => {
  pageHidden = false;
  if (event.persisted) {
    manualNumber = null;
    refreshSaved();
  }
  startTracking();
});

function canSavePosition(position) {
  if (!Number.isFinite(position?.timestamp)) return false;
  const age = Date.now() - position.timestamp;
  const { accuracy } = position.coords;
  return age >= 0 && age <= SAVE_MAX_AGE &&
    Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= SAVE_MAX_ACCURACY;
}

function currentPosition() {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, GPS_OPTIONS));
}

$("saveBtn").addEventListener("click", async () => {
  const visit = foregroundVisit;
  const button = $("saveBtn");
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Saving…";
  message("Saving your location…");
  try {
    let position = latestLiveFix;
    const reuseLiveFix = canSavePosition(position);
    try {
      if (!reuseLiveFix) {
        message("Getting your GPS location…");
        position = await currentPosition();
      }
    } catch (error) {
      if (visit === foregroundVisit && isForeground()) {
        message(`${gpsError(error)}. Check location permissions or try again.`);
      }
      return;
    }
    if (visit !== foregroundVisit || !isForeground()) return;
    if (!reuseLiveFix && !canSavePosition(position)) {
      message("GPS fix was too old or inaccurate. Wait for a stronger signal and try again.");
      return;
    }
    try {
      const latest = readSaved();
      const usedNumbers = new Set(latest.pins.map(pin => pin.number));
      let number = latest.nextNumber;
      while (usedNumbers.has(number)) number++;
      if (!Number.isSafeInteger(number)) throw new Error("No pin numbers available");

      const pin = { ...fromPosition(position), number };
      writeSaved({ ...latest, pins: [...latest.pins, pin], nextNumber: number + 1 });
      if (postcodeEnabled && mayHaveUkPostcode(pin)) {
        newPostcodePins.add(number);
        schedulePostcodes();
      }
      if (map && here) fitDestination();
      else if (map) map.setView(coordinates(pin), 16);
      message(`Saved as Pin ${pin.number}.`);
    } catch {
      message("Could not save the pin. Check device storage and try again.");
    }
  } finally {
    button.textContent = label;
    button.disabled = false;
  }
});

function editPinName(pin) {
  const dialog = $("editNameDialog");
  const input = $("pinNameInput");
  const error = $("editNameError");
  const label = `Pin ${pin.number}`;
  $("editNameTitle").textContent = `Edit name for ${label}`;
  input.value = pin.name ?? "";
  input.placeholder = label;
  error.textContent = "";

  $("editNameForm").onsubmit = event => {
    event.preventDefault();
    try {
      const latest = readSaved();
      const current = latest.pins.find(item => item.number === pin.number);
      if (!current) {
        error.textContent = `${label} was deleted.`;
        return;
      }

      const name = input.value.trim();
      if (name) current.name = name;
      else delete current.name;

      writeSaved(latest);
      dialog.close();
      $("savedDialog").querySelector(`[data-edit-pin="${pin.number}"]`)?.focus();
    } catch {
      error.textContent = "Could not save the name. Check device storage and try again.";
    }
  };
  dialog.showModal();
}

function renderList() {
  $("pinList").replaceChildren();
  pinRows.clear();
  $("empty").hidden = saved.pins.length > 0;
  $("auto").disabled = manualNumber === null;
  for (const pin of saved.pins) {
    const label = `Pin ${pin.number}`;
    const row = document.createElement("li");
    row.className = "pin-row";
    const choose = document.createElement("button");
    choose.className = "pin-choice";
    choose.setAttribute("aria-pressed", String(pin.number === activeNumber));
    const details = document.createElement("small");
    details.textContent = coordinates(pin).map(value => value.toFixed(6)).join(", ");
    const fields = {
      label: document.createElement("span"), area: document.createElement("small"),
      custom: document.createElement("small"), state: document.createElement("small")
    };
    fields.label.className = "pin-label";
    fields.area.className = "pin-area";
    fields.custom.className = "pin-custom";
    fields.state.className = "pin-lookup-state";
    renderPinDetails(pin, fields);
    pinRows.set(pin.number, fields);
    choose.append(fields.label, fields.area, fields.custom, fields.state, details);
    choose.onclick = () => {
      $("savedDialog").close();
      selectPin(pin.number);
    };
    const remove = document.createElement("button");
    remove.textContent = "Delete";
    remove.setAttribute("aria-label", `Delete ${label}`);
    remove.onclick = () => {
      if (!confirm(`Delete ${label}?`)) return;
      try {
        const latest = readSaved();
        writeSaved({ ...latest, pins: latest.pins.filter(item => item.number !== pin.number) });
        $("savedDialog").querySelector("[data-close]").focus();
        message(`${label} deleted.`);
      } catch {
        message("Could not delete the pin. Check device storage and try again.");
        $("savedDialog").close();
      }
    };
    const edit = document.createElement("button");
    edit.textContent = "Edit Name";
    edit.dataset.editPin = pin.number;
    edit.setAttribute("aria-label", `Edit Name for ${label}`);
    edit.onclick = () => editPinName(pin);
    row.append(choose, edit, remove);
    $("pinList").append(row);
  }
}

$("resetNumbering").onclick = () => {
  if (!confirm("Reset pin numbering from Pin 1? Existing pins will not be deleted or renumbered. New pins will skip numbers already in use.")) return;

  const status = $("resetNumberingStatus");
  try {
    writeSaved({ ...readSaved(), nextNumber: 1, numberingReset: true });
    status.textContent = "Pin numbering reset. New pins will skip numbers in use.";
  } catch {
    status.textContent = "Could not reset numbering. Check device storage and try again.";
  }
};

function parseBackup(text) {
  const backup = JSON.parse(text);
  if (backup?.format !== "zahid-tech-saved-locations" || backup.version !== BACKUP_VERSION) {
    throw new Error("Unsupported backup format.");
  }
  const { pins, nextNumber, numberingReset } = backup;
  if (!Array.isArray(pins) || !Number.isSafeInteger(nextNumber) || nextNumber < 1 ||
      (numberingReset !== undefined && numberingReset !== true)) {
    throw new Error("Invalid backup settings.");
  }

  const numbers = new Set();
  const restored = pins.map(pin => {
    if (!pin || !isValidPin(pin) || numbers.has(pin.number) ||
        (!numberingReset && pin.number >= nextNumber) ||
        (pin.name !== undefined && (typeof pin.name !== "string" || !pin.name.trim()))) {
      throw new Error("Invalid backup pin.");
    }

    const { lat, lng, number, name } = pin;
    numbers.add(number);
    return copyPostcodeFields(pin, name === undefined ? { lat, lng, number } : { lat, lng, number, name });
  });
  return numberingReset ? { pins: restored, nextNumber, numberingReset } : { pins: restored, nextNumber };
}

function locationFile(content, kind, extension, type) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  return new File([content], `ZaHiD-Tech-${kind}-${timestamp}-${crypto.randomUUID()}.${extension}`, { type });
}

function backupFile({ pins, ...numbering }) {
  const backup = {
    format: "zahid-tech-saved-locations", version: BACKUP_VERSION,
    pins: pins.map(({ postcodeLookup, ...pin }) => pin), ...numbering
  };
  return locationFile(JSON.stringify(backup, null, 2), "backup", "json", "application/json");
}

async function shareOrDownload(file) {
  const data = { files: [file] };
  if (typeof navigator.share === "function") {
    try {
      if (navigator.canShare?.(data)) {
        await navigator.share(data);
        return "shared";
      }
    } catch (error) {
      if (error?.name === "AbortError") return "cancelled";
    }
  }

  const link = document.createElement("a");
  const url = URL.createObjectURL(file);
  try {
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Give Safari time to read the file before releasing its URL.
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return "downloaded";
}

$("backupLocations").onclick = async () => {
  const status = $("backupRestoreStatus");
  try {
    const result = await shareOrDownload(backupFile(readSaved()));
    status.textContent = {
      shared: "Backup shared.", downloaded: "Backup download started.", cancelled: "Backup cancelled."
    }[result];
  } catch {
    status.textContent = "Could not create a backup.";
  }
};

function escapeXml(text) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;", "\r": "&#13;" };
  return String(text)
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/[&<>"'\r]/g, character => entities[character]);
}

function decimalCoordinate(value) {
  // XML coordinate types require decimal notation, including for very small values.
  return String(value).replace(/^(-?)(\d)(?:\.(\d+))?e-(\d+)$/, (_, sign, digit, rest = "", power) =>
    `${sign}0.${"0".repeat(Number(power) - 1)}${digit}${rest}`);
}

function kmlExport(pins) {
  const placemarks = pins.map(pin => {
    const fields = [["Pin Number", pin.number], ["Custom Name", pin.name], ["Postcode", pin.postcode], ["Area", pin.area]];
    const metadata = fields.filter(([, value]) => value !== undefined).map(([name, value]) =>
      `<Data name="${name}"><value>${escapeXml(value)}</value></Data>`).join("");
    return `<Placemark><name>${escapeXml(pin.name ?? `Pin ${pin.number}`)}</name><ExtendedData>${metadata}</ExtendedData><Point><coordinates>${decimalCoordinate(pin.lng)},${decimalCoordinate(pin.lat)}</coordinates></Point></Placemark>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>ZaHiD Tech Saved Locations</name>\n${placemarks.join("\n")}\n</Document></kml>\n`;
}

function gpxExport(pins) {
  const waypoints = pins.map(pin => {
    const description = [`Pin ${pin.number}`, pin.postcode && `Postcode: ${pin.postcode}`, pin.area && `Area: ${pin.area}`].filter(Boolean).join("\n");
    // GPX uses [-180, 180). Keep the exact stored spelling separately at the antimeridian.
    const longitude = pin.lng === 180 ? -180 : pin.lng;
    const fields = [["pinNumber", pin.number], ["postcode", pin.postcode], ["area", pin.area], ["originalLongitude", pin.lng === 180 ? pin.lng : undefined]];
    const metadata = fields.filter(([, value]) => value !== undefined).map(([name, value]) =>
      `<zahid:${name}>${escapeXml(value)}</zahid:${name}>`).join("");
    return `<wpt lat="${decimalCoordinate(pin.lat)}" lon="${decimalCoordinate(longitude)}"><name>${escapeXml(pin.name ?? `Pin ${pin.number}`)}</name><desc>${escapeXml(description)}</desc><extensions>${metadata}</extensions></wpt>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ZaHiD Tech" xmlns="http://www.topografix.com/GPX/1/1" xmlns:zahid="https://zahid-iyaz.github.io/ZaHiD-Tech/gpx/1">\n${waypoints.join("\n")}\n</gpx>\n`;
}

function csvText(value = "") {
  const formulaStart = /^[\s\u0000-\u001f\u007f]*[=+@\-＝＋＠－]|^ *[\t\r\n]/u;
  const safe = formulaStart.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function csvExport(pins) {
  const rows = pins.map(pin => [
    pin.number, csvText(pin.name), decimalCoordinate(pin.lat), decimalCoordinate(pin.lng), csvText(pin.postcode), csvText(pin.area)
  ].join(","));
  return `\uFEFFPin Number,Custom Name,Latitude,Longitude,Postcode,Area\r\n${rows.join("\r\n")}\r\n`;
}

const mapExports = {
  kml: { serialize: kmlExport, type: "application/vnd.google-earth.kml+xml" },
  gpx: { serialize: gpxExport, type: "application/gpx+xml" },
  csv: { serialize: csvExport, type: "text/csv;charset=utf-8" }
};

async function exportLocations(format) {
  const status = $("exportStatus");
  status.textContent = "";
  try {
    const data = readSaved();
    if (!data.pins.length) {
      status.textContent = "There are no saved locations to export.";
      return;
    }
    const file = format === "json" ? backupFile(data) :
      locationFile(mapExports[format].serialize(data.pins), "locations", format, mapExports[format].type);
    const result = await shareOrDownload(file);
    if (result !== "cancelled") status.textContent = result === "shared" ? "Export shared." : "Export download started.";
  } catch {
    status.textContent = "Could not export saved locations. Try again.";
  }
}

$("exportLocations").onclick = () => {
  $("exportStatus").textContent = saved.pins.length ? "" : "There are no saved locations to export.";
  $("exportDialog").showModal();
};
for (const [id, format] of [["exportKml", "kml"], ["exportGpx", "gpx"], ["exportCsv", "csv"], ["exportJson", "json"]]) {
  $(id).onclick = () => exportLocations(format);
}

$("restoreLocations").onclick = () => $("restoreFile").click();
$("restoreFile").onchange = async event => {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = "";
  if (!file) return;

  const button = $("restoreLocations");
  const status = $("backupRestoreStatus");
  button.disabled = true;
  status.textContent = "Checking backup…";
  try {
    let restored;
    try {
      restored = parseBackup(await file.text());
    } catch {
      status.textContent = "Could not read this ZaHiD Tech backup. Choose a valid backup JSON file.";
      return;
    }

    const count = restored.pins.length;
    if (!confirm(`Restore ${count} saved ${count === 1 ? "location" : "locations"}? This will replace all currently saved pins and numbering settings.`)) {
      status.textContent = "Restore cancelled.";
      return;
    }

    writeSaved(restored, true);
    status.textContent = `Restored ${count} saved ${count === 1 ? "location" : "locations"}.`;
  } catch {
    status.textContent = "Could not restore the backup. Check device storage and try again.";
  } finally {
    button.disabled = false;
  }
};

function openSaved() {
  $("resetNumberingStatus").textContent = "";
  $("backupRestoreStatus").textContent = "";
  renderList();
  $("savedDialog").showModal();
}

$("liveToggle").onclick = () => setLive(!live);
$("fitDestination").onclick = showDestinationOnMap;
$("zoomIn").onclick = () => map?.zoomIn(1, { animate: false });
$("zoomOut").onclick = () => map?.zoomOut(1, { animate: false });
$("recenter").onclick = () => {
  if (here) map?.setView(coordinates(here), Math.max(map.getZoom(), 15));
  else {
    recenterOnFix = true;
    setLive(true);
  }
};
$("copyDestination").onclick = async event => {
  const point = event.currentTarget.dataset.coordinates;
  if (!point) return;

  try {
    await navigator.clipboard.writeText(point);
    message(`Copied destination: ${point}`);
  } catch {
    message(`Select and copy these coordinates: ${point}`);
  }
};
let shareStatusTimer;
$("shareApp").onclick = async () => {
  const status = $("shareStatus");
  clearTimeout(shareStatusTimer);
  status.textContent = "";

  if (typeof navigator.share === "function") {
    try {
      await navigator.share(APP_SHARE_DATA);
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }

  try {
    await navigator.clipboard.writeText(APP_SHARE_DATA.url);
    status.textContent = "App link copied.";
    shareStatusTimer = setTimeout(() => { status.textContent = ""; }, 3000);
  } catch {
    $("shareUrl").value = APP_SHARE_DATA.url;
    $("shareDialog").showModal();
  }
};
$("shareUrl").onclick = event => event.currentTarget.select();
$("choose").onclick = openSaved;
$("settings").onclick = () => $("settingsDialog").showModal();
$("manage").onclick = () => {
  $("settingsDialog").close();
  openSaved();
};
$("auto").onclick = () => {
  manualNumber = null;
  render();
  $("savedDialog").close();
  showDestinationOnMap();
};
$("fit").onclick = () => {
  $("savedDialog").close();
  setShowAllPins(!showAllPins);
  if (showAllPins) {
    fitPins();
    $("map").scrollIntoView();
  } else {
    showDestinationOnMap();
  }
};
document.querySelectorAll("[data-close]").forEach(button => {
  button.onclick = () => $(button.dataset.close).close();
});
const appChoices = [...$("providers").querySelectorAll("button")];
for (const button of appChoices) {
  button.onclick = () => {
    provider = button.dataset.provider;
    for (const choice of appChoices) choice.setAttribute("aria-pressed", String(choice === button));
    render();
  };
}
window.addEventListener("storage", event => {
  if (event.key === DB_KEY || event.key === null) refreshSaved();
  if (event.key === SHOW_ALL_KEY || event.key === null) readShowAllPins();
});

function setShowAllPins(enabled) {
  try {
    localStorage.setItem(SHOW_ALL_KEY, String(enabled));
  } catch {
    message("Could not keep the map display preference on this device.");
  }
  showAllPins = enabled;
  renderPinVisibility();
}

function readShowAllPins() {
  try {
    showAllPins = localStorage.getItem(SHOW_ALL_KEY) === "true";
  } catch {
    showAllPins = false;
  }
  renderPinVisibility();
}

function renderPinVisibility() {
  $("showAllPins").setAttribute("aria-checked", String(showAllPins));
  $("fit").textContent = showAllPins ? "Hide All Other Pins" : "Show All on Map";
  render();
}

function mayHaveUkPostcode({ lat, lng }) {
  // A coarse prefilter avoids sending coordinates well outside UK coverage.
  return lat >= 49.8 && lat <= 61 && lng >= -8.7 && lng <= 2.1;
}

function needsPostcode(pin) {
  return mayHaveUkPostcode(pin) && !(pin.postcode?.trim() && pin.area?.trim()) &&
    !pin.postcodeLookup?.done && (pin.postcodeLookup?.attempts || 0) < POSTCODE_MAX_ATTEMPTS;
}

function renderPinDetails(pin, fields) {
  const postcode = pin.postcode?.trim();
  const pending = postcodeTask?.pin?.number === pin.number && postcodeTask.pin.postcodeLookup.id === pin.postcodeLookup?.id;
  fields.label.textContent = postcode ? `Pin ${pin.number} (${postcode})` : `Pin ${pin.number}`;
  fields.area.hidden = pending && !pin.area?.trim();
  fields.area.textContent = pin.area?.trim() || "Area unavailable";
  fields.custom.hidden = !pin.name;
  fields.custom.textContent = pin.name || "";
  fields.state.textContent = pending ? "Looking up postcode and area…" : postcode ? "Approximate postcode" : "Postcode unavailable";
  fields.state.hidden = false;
}

function postcodeConsent() {
  try {
    return localStorage.getItem(POSTCODE_CONSENT_KEY) === "true";
  } catch {
    return false;
  }
}

function renderPostcodes() {
  const remaining = saved.pins.some(needsPostcode);
  $("togglePostcodes").textContent = postcodeEnabled ? "Turn off postcode lookup" : "Enable postcode lookup";
  $("continuePostcodes").hidden = !postcodeEnabled || !remaining || postcodeBudget > 0;
  $("postcodeStatus").textContent = !postcodeEnabled ? "Automatic lookup is off."
    : navigator.onLine === false ? "Offline. Pending lookups resume when you reconnect."
    : remaining && !postcodeBudget ? "This lookup session has reached its limit."
    : remaining ? "Automatic lookup is on. Saved pins are checked gradually." : "Automatic lookup is on.";
  $("postcodeProgress").textContent = postcodeTask?.pin ? `Looking up postcode and area for Pin ${postcodeTask.pin.number}…` : "";
  render();
  if ($("savedDialog").open) {
    for (const pin of saved.pins) {
      const fields = pinRows.get(pin.number);
      if (fields) renderPinDetails(pin, fields);
    }
  }
}

function setPostcodeConsentFromStorage() {
  postcodeEnabled = postcodeConsent();
  if (!postcodeEnabled && postcodeTask) {
    postcodeTask.cancelled = true;
    postcodeTask.controller.abort();
  }
  if (postcodeEnabled || postcodeTask || $("postcodeDialog").open) renderPostcodes();
  schedulePostcodes();
}

function editLookupRecord(number, matches, edit) {
  // Read again at the write boundary and change only the lookup fields on the current record.
  const latest = JSON.parse(localStorage.getItem(DB_KEY) ?? "null");
  const pin = latest?.pins.find(record => record?.number === number && isValidPin(record));
  if (!pin || !matches(pin)) return null;
  edit(pin);
  localStorage.setItem(DB_KEY, JSON.stringify(latest));
  saved = readSaved();
  return pin;
}

function schedulePostcodes() {
  clearTimeout(postcodeTimer);
  if (!postcodeEnabled || postcodeTask || postcodeLocking || navigator.onLine === false || !isForeground()) return;
  const candidates = saved.pins.filter(pin => needsPostcode(pin) && (postcodeBudget || newPostcodePins.has(pin.number)));
  if (!candidates.length) return;
  const due = candidates.reduce((time, pin) => Math.min(time, pin.postcodeLookup?.retryAt || 0), Infinity);
  postcodeTimer = setTimeout(runPostcodeLookup, Math.min(2147483647, Math.max(0, due - Date.now(), nextPostcodeRequest - Date.now())));
}

async function fetchPostcode(pin, signal) {
  const query = new URLSearchParams({
    lat: String(pin.lat), lon: String(pin.lng), limit: "1", radius: String(POSTCODE_RADIUS),
    filter: "postcode,bua,admin_district,country,distance"
  });
  const response = await fetch(`https://api.postcodes.io/postcodes?${query}`, {
    signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store"
  });
  if (!response.ok) {
    const error = new Error("Postcode provider unavailable.");
    if (response.status === 429) {
      const retry = response.headers.get("Retry-After");
      const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      error.retryAfter = Math.max(120000, Number.isFinite(delay) ? delay : 0);
    }
    throw error;
  }
  const { status, result } = await response.json();
  if (status !== 200 || (result !== null && !Array.isArray(result))) throw new Error("Invalid postcode response.");
  const nearest = result?.[0];
  if (!nearest || !["England", "Wales", "Scotland", "Northern Ireland"].includes(nearest.country) ||
      !Number.isFinite(nearest.distance) || nearest.distance < 0 || nearest.distance > POSTCODE_RADIUS) return {};
  const postcode = typeof nearest.postcode === "string" ? nearest.postcode.trim().toUpperCase() : "";
  if (!/^(?:[A-Z]{1,2}[0-9][A-Z0-9]?|GIR) [0-9][A-Z]{2}$/.test(postcode)) return {};
  const area = [nearest.bua, nearest.admin_district].find(value => typeof value === "string" && value.trim());
  return area ? { postcode, area: area.trim() } : { postcode };
}

async function runPostcodeLookup() {
  if (!navigator.locks?.request) {
    await lookupNextPostcode();
    return;
  }
  if (postcodeLocking) return;
  postcodeLocking = true;
  try {
    await navigator.locks.request("zahid-tech-postcodes", { ifAvailable: true }, async lock => {
      if (!lock) {
        nextPostcodeRequest = Math.max(nextPostcodeRequest, Date.now() + POSTCODE_INTERVAL);
      } else {
        const previous = nextPostcodeRequest;
        await lookupNextPostcode();
        if (nextPostcodeRequest !== previous) {
          const delay = Math.min(POSTCODE_INTERVAL, nextPostcodeRequest - Date.now());
          if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        }
      }
    });
  } catch {
    await lookupNextPostcode();
  } finally {
    postcodeLocking = false;
    schedulePostcodes();
  }
}

async function lookupNextPostcode() {
  if (postcodeTask || !postcodeConsent() || navigator.onLine === false || !isForeground()) return;
  const now = Date.now();
  if (now < nextPostcodeRequest) {
    schedulePostcodes();
    return;
  }
  const candidates = saved.pins.filter(pin => needsPostcode(pin) && (pin.postcodeLookup?.retryAt || 0) <= now);
  const candidate = candidates.find(pin => newPostcodePins.has(pin.number)) || (postcodeBudget ? candidates[0] : null);
  if (!candidate) {
    schedulePostcodes();
    return;
  }
  const task = { controller: new AbortController() };
  postcodeTask = task;
  let timeout;
  try {
    const id = crypto.randomUUID();
    const pin = editLookupRecord(candidate.number, current =>
      current.lat === candidate.lat && current.lng === candidate.lng &&
      current.postcodeLookup?.id === candidate.postcodeLookup?.id &&
      (typeof current.postcode === "string" ? current.postcode : undefined) === candidate.postcode &&
      (typeof current.area === "string" ? current.area : undefined) === candidate.area,
      current => { current.postcodeLookup = { id, attempts: candidate.postcodeLookup?.attempts || 0 }; });
    if (!pin) {
      saved = readSaved();
      return;
    }
    task.pin = pin;
    if (!newPostcodePins.has(pin.number)) postcodeBudget--;
    nextPostcodeRequest = Date.now() + POSTCODE_INTERVAL;
    renderPostcodes();
    timeout = setTimeout(() => task.controller.abort(), 8000);
    let metadata, retryAt;
    try {
      metadata = await fetchPostcode(pin, task.controller.signal);
    } catch (error) {
      if (error?.retryAfter) nextPostcodeRequest = Math.max(nextPostcodeRequest, Date.now() + error.retryAfter);
      retryAt = Math.max(nextPostcodeRequest, Date.now() + 15000 * 4 ** pin.postcodeLookup.attempts);
    }
    if (task.cancelled || !postcodeConsent()) return;
    const attempts = pin.postcodeLookup.attempts + 1;
    const done = Boolean(metadata) || attempts >= POSTCODE_MAX_ATTEMPTS;
    const updated = editLookupRecord(pin.number, current =>
      current.postcodeLookup?.id === id && current.lat === pin.lat && current.lng === pin.lng,
      current => {
        if (metadata?.postcode && !(typeof current.postcode === "string" && current.postcode.trim())) current.postcode = metadata.postcode;
        if (metadata?.area && current.postcode?.trim().toUpperCase() === metadata.postcode &&
            !(typeof current.area === "string" && current.area.trim())) current.area = metadata.area;
        current.postcodeLookup = done ? { id, done: true } : { id, attempts, retryAt };
      });
    if (done && updated) newPostcodePins.delete(pin.number);
  } catch {
    // Stop automatic work if local storage cannot safely persist its identity or results.
    postcodeBudget = 0;
    newPostcodePins.clear();
  } finally {
    clearTimeout(timeout);
    postcodeTask = undefined;
    renderPostcodes();
    schedulePostcodes();
  }
}

function openPostcodeSettings() {
  renderPostcodes();
  $("postcodeDialog").showModal();
}

$("postcodeSettings").onclick = openPostcodeSettings;
$("savedPostcodeSettings").onclick = openPostcodeSettings;
$("togglePostcodes").onclick = () => {
  try {
    localStorage.setItem(POSTCODE_CONSENT_KEY, String(!postcodeEnabled));
    postcodeBudget = POSTCODE_SESSION_SIZE;
    setPostcodeConsentFromStorage();
    renderPostcodes();
  } catch {
    $("postcodeStatus").textContent = "Could not save your lookup preference.";
  }
};
$("continuePostcodes").onclick = () => {
  postcodeBudget = POSTCODE_SESSION_SIZE;
  renderPostcodes();
  schedulePostcodes();
};
window.addEventListener("storage", event => {
  if (event.key === POSTCODE_CONSENT_KEY || event.key === null) setPostcodeConsentFromStorage();
});
window.addEventListener("online", () => { renderPostcodes(); schedulePostcodes(); });
window.addEventListener("offline", () => { renderPostcodes(); schedulePostcodes(); });
document.addEventListener("visibilitychange", schedulePostcodes);
window.addEventListener("pageshow", schedulePostcodes);

$("showAllPins").onclick = () => setShowAllPins(!showAllPins);
initMap();
readShowAllPins();
refreshSaved();
setPostcodeConsentFromStorage();
setLive(true);

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(registration => {
    function checkForUpdate() {
      if (document.visibilityState === "visible") registration.update().catch(() => {});
    }
    document.addEventListener("visibilitychange", checkForUpdate);
    window.addEventListener("pageshow", event => { if (event.persisted) checkForUpdate(); });
  }).catch(error => console.warn("Offline setup failed", error));
}
