# Higgskeeper: project context

Local GUI that sorts Higgsfield assets into folders. See README.md for use and for the reason it exists.

## Run

`npm ci`, then `npm start`, then open http://localhost:4455. Node 22.13 or later. No build step.
Changes in `public/` need a page reload. Changes in `server.mjs` need a restart.

## Files

- `server.mjs`: HTTP server, OAuth, MCP client, sync, SQLite (`node:sqlite`)
- `public/app.js`, `public/style.css`, `public/index.html`: client, plain JavaScript
- `data/`: database and OAuth tokens. Never commit, print or delete it

## Product decisions

- Metadata only. Do not download media.
- The app only reads from Higgsfield. Folders are local.
- An asset is in one folder, or in Unsorted (`folder_id` is null).
- A folder shows and counts only its direct assets, never those in its subfolders.
- When a folder is deleted, its contents go up one level.
- The look follows the Higgsfield site: dark only, `#0f1113` page, `#131416` panels, `#d1fe17` accent, Inter. Do not use the Higgsfield logo.

## Technical facts

- The Higgsfield REST API has no list endpoint, so the data comes from `https://mcp.higgsfield.ai/mcp`. Sign-in uses OAuth with dynamic client registration and PKCE.
- A hosted Claude artifact was rejected because its security policy blocks remote images.
- `show_generations`, `show_medias` and `list_workspaces` answer in TOON. The project tools answer in JSON. `parseResult` accepts both.
- TOON has two shapes: a table when all items have the same fields, and a list when they differ (for example `nsfw` items with a null `url`).
- History cursors are timestamps, with a maximum page size of 100. Project tools use opaque cursors, with a maximum of 50.
- Image thumbnails: replace the extension with `_min.webp`. Video thumbnails: `https://cdn.higgsfield.ai/<user>/<name>_thumbnail.webp`. Both patterns come from observed URLs, not from documentation. Images fall back to the original file.
- `placed=1` means that the user placed the asset. Project import must not move it.

- The database file is still `data/organizer.db`, from the first name of the project. Do not rename it without a migration.

## Security rules to keep

- Listen on 127.0.0.1 only.
- Keep the Host, Origin and JSON content-type checks, and the strict CSP (no inline scripts or styles).
- Show remote values with `textContent`, never as HTML.
