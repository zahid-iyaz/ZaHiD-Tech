# ZaHiD Tech

ZaHiD Tech is a mobile-first PWA for saving GPS coordinates and navigating
back to saved places. It embeds Leaflet with an OpenStreetMap basemap served by FOSSGIS.

- Tap **+ SAVE LOCATION** at the bottom of the map to save your location.
  Pins are numbered automatically and keep their numbers after deletion.
- Live Location starts on and requests a fresh fix whenever the app returns to
  the foreground. A red dot shows your position and a pink numbered dot shows
  the nearest saved pin. Tap the nearest-location panel to bring both into view.
  Distances are straight-line estimates.
- Choose Another Pin opens the saved-locations sheet. Select a pin to
  show it as the pink destination, or choose Use nearest automatically to return
  to automatic mode. Settings → Show All Saved Pins also displays the other pins.
- Select Waze, Google Maps, or Apple Maps, then tap Navigate to open directions.

Pins are stored in this browser under the localStorage key
`zahid-tech-pins-v1`. Clearing website data removes saved pins.

## Back up and restore saved locations

Open **Choose Another Pin** and tap **Backup Saved Locations**. In Safari,
choose **Save to Files** from the share sheet if available, then select an
On My iPhone or iCloud Drive folder. Browsers without file sharing download
the JSON file. Each backup has a unique date-and-time filename.

To import a backup, tap **Restore Saved Locations**, select the JSON file,
and confirm the replacement. Restoring replaces the saved pins and numbering
settings on this device.

Tap **Export Saved Locations** in the same list to save all pins, including
hidden pins, to KML (Google Earth and Google My Maps), GPX, CSV, or the original
ZaHiD Tech JSON backup format. Files are generated on-device. If the browser
cannot share a file directly, it downloads the file instead.

## Run locally

Serve the project with `python3 -m http.server 8000` and open
`http://localhost:8000`. No build or dependency install is needed.
HTTPS or localhost is required for geolocation and service workers.

GitHub Pages can serve the project from its repository root at
`/ZaHiD-Tech/`. On iPhone, open the HTTPS page in Safari, tap Share, and
choose Add to Home Screen. Launch the app and grant location access.
The service worker caches the app shell and Leaflet. OpenStreetMap tiles
and external navigation services require connectivity.

The installed app checks for shell updates when opened online. If it is already
displaying an older page, a full close and reopen online loads the updated shell
once it is ready. Saved pins stay on the device.

Run the app regression tests with `node --test tests/app.test.cjs`.
With Playwright and Chromium installed, run the mobile interface and offline
upgrade tests with `node --test tests/interface.playwright.cjs`.
