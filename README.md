# 90 Days

A personal journal and habit app for a 90-day plan. It runs in the browser and can be added to an iPhone home screen, where it opens full screen and works offline.

**Open the app:** https://sannaiqbal1.github.io/90-Days/

## Privacy

Everything you type is stored **only on your phone**. Nothing is sent to this repository or anywhere else. This repository holds only the app's code.

Because the data lives on one device, use **Setup → Export backup** every Sunday and save the file to Files or iCloud Drive. Deleting the app from your home screen deletes its data.

## Files

| File | What it does |
|---|---|
| `index.html` | The page that loads the app |
| `app.js` | Everything the app does (screens, saving, backups) |
| `app.css` | Colours, fonts and layout |
| `sw.js` | Keeps a copy of the app on your phone so it works offline |
| `manifest.webmanifest` | Name and icon used when you add it to your home screen |
| `reminders.ics` | Calendar reminders (morning, evening, Sunday). Open it in Safari to add them |
| `fonts/`, `icons/` | The Outfit font and the app icon |

## Updating the app

When `app.js` or `app.css` changes, the `VERSION` in `sw.js` must change too. Otherwise phones keep using the old saved copy.
