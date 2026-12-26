# Higgskeeper

**Housekeeping for your Higgsfield assets.** A small local app that reads your generation history and lets you sort it quickly, with the mouse or the keyboard.

It stores metadata only. It does not download your media, and it does not change anything in your Higgsfield account.

> Unofficial project. It is not affiliated with, endorsed by, or supported by Higgsfield.

<p align="center">
  <img src="docs/images/main-screen.png" alt="Main screen: the folder tree on the left, the Unsorted view grouped by day, and three selected assets with the action bar" width="800">
</p>
<p align="center"><em>See what is left to sort, select it, and send it to a folder with one key.</em></p>

## Why this exists

Higgsfield makes it easy to generate a lot of images and videos. It does not make it easy to find them again.

- **The Assets page has no folders.** Every generation goes into one long list. After some hundred assets, the good results are lost between tests, variations and rejects.
- **Folders exist only inside projects**, such as Cinema Studio projects. They do not organize the Assets page, where everything else is.
- **The REST API cannot help.** Its [OpenAPI file](https://docs.higgsfield.ai/docs/openapi.json) has only one `GET` operation: the status of one request, by ID. No endpoint lists your generations, so you cannot build an organizer on it.

But the official [Higgsfield MCP server](https://mcp.higgsfield.ai/mcp) can list your history. It is made for AI agents, but any MCP client can use it. This app is that client: it reads the metadata through MCP, saves it in a local SQLite database, and adds the missing part, which is a fast GUI with folders.

The API details above are from December 2026. If Higgsfield adds folders to the Assets page, you possibly do not need this app. That would be a good result.

## Features

- Folders and subfolders, with drag and drop
- **Unsorted** view, so that you always see what is left to organize
- Assets grouped by day, with one click to select a full day
- Folder search with the keyboard: press `M`, type a name, press Enter
- Import of your Higgsfield projects as the first folders
- Filters by type, model and source, and search by file name
- **Hide** for rejected assets, and undo for moves and hides
- Preview for images, video and audio
- Incremental sync: after the first sync, it reads only new assets

## Screenshots

The screenshots show a demo library with stock photos, not real generations.

### Move with the keyboard

Sort a selection without the mouse: press `M`, type some letters of the folder name, and press Enter. If the folder does not exist, the same field creates it.

![Move dialog with the text "co", the match "Client work / Coastal Coffee" and the option to create a folder](docs/images/move-palette.png)

### Folders view

Find a folder by its content, not only by its name. Each top-level folder is a card with previews of its assets and its counts.

![Folders view with five folder cards, each with three previews, the asset count and the subfolder count](docs/images/folder-cards.png)

### Preview

Examine an asset at full size before you decide where it goes. Press Space to open it, and use the arrows to go to the next one.

![Preview dialog with one image, its file name, model and folder, and the "Open original" link](docs/images/preview.png)

## Quick start

Necessary: [Node.js](https://nodejs.org) 22.13 or later, and a Higgsfield account with MCP access.

Clone or download this repository. Then, in its folder:

```bash
npm ci
npm start
```

1. Open <http://localhost:4455>.
2. Select **Connect Higgsfield** and sign in. No API key is necessary.
3. Wait for the first sync.
4. Optional: select **Import projects as folders**.

## Use

### Keyboard and mouse

| Input                        | Action                                                       |
| ---------------------------- | ------------------------------------------------------------ |
| Click                        | Select or deselect an asset                                  |
| Shift+click                  | Select a range                                               |
| Arrows                       | Move the cursor                                              |
| Shift+arrows                 | Extend the selection                                         |
| `X`                          | Select or deselect the asset at the cursor                   |
| `M`                          | Move to a folder. Type `Client / Campaign` to create folders |
| `R`                          | Move to the last folder again                                |
| `U`                          | Move to Unsorted                                             |
| `H`                          | Hide, or show again in the Hidden view                       |
| Space, Enter or double-click | Preview                                                      |
| Ctrl+A, Ctrl+Z               | Select all, undo                                             |
| Esc                          | Clear the selection                                          |
| `N`                          | New folder                                                   |
| `/`                          | Search                                                       |

On macOS, Cmd also works in place of Ctrl.

### Folders

- Drag assets to a folder, or drag a folder to a new parent.
- Right-click a folder to rename it, add a subfolder, move it or delete it.
- When you delete a folder, its contents go up one level. No assets are deleted.
- A folder shows only the assets directly in it, not those in its subfolders.
- The **Folders** view shows the top-level folders as cards with previews.

### Sync

| Button                     | What it does                                                                 |
| -------------------------- | ---------------------------------------------------------------------------- |
| Sync new assets            | Reads new items only. This also runs when you open the page                  |
| Import projects as folders | Copies your project folders. It does not move assets that you already placed |
| Full sync                  | Reads the full history again                                                 |

## How it works

```text
Browser (localhost:4455)  <-->  server.mjs  <-->  Higgsfield MCP server (OAuth)
        |                           |
        |                           +-- data/organizer.db   metadata and folders
        |                           +-- data/auth.json      OAuth tokens
        |
        +-- thumbnails and previews load directly from the Higgsfield CDN
```

- **Server:** one Node.js file with two direct dependencies, the MCP SDK and a TOON parser. SQLite is part of Node.
- **Client:** plain HTML, CSS and JavaScript. There is no build step.
- **MCP tools:** `show_generations`, `show_medias`, `list_workspaces`, `list_projects`, `list_folders` and `list_project_assets`. All of them only read data.

## Settings

Set these environment variables before you start the app.

| Variable     | Default                         | Purpose                                |
| ------------ | ------------------------------- | -------------------------------------- |
| `PORT`       | `4455`                          | Local port                             |
| `DATA_DIR`   | `./data`                        | Folder for the database and the tokens |
| `HF_MCP_URL` | `https://mcp.higgsfield.ai/mcp` | MCP server address                     |

To back up your folders, stop the app and copy the `data/` folder.

## Security

- `data/auth.json` contains your OAuth tokens **in plain text**. Do not share it. Git ignores the `data/` folder.
- The app listens only on `127.0.0.1` and **has no login**. Do not put it on a public server or behind a public proxy.
- The app rejects requests from other sites and unknown host names.

## Limits

- Folders exist only in this app. They do not appear on the Higgsfield site.
- Each asset can be in one folder only.
- You cannot search by prompt, because the history list does not include prompts.
- The app is not a backup of your media. If Higgsfield deletes a file, its preview stops working.
- MCP tools are made for agents and are not a stable public API. A change by Higgsfield can break the sync.
- Undo does not include folder changes, and it is lost when you reload the page.

## Contributing

Issues and pull requests are welcome. If the sync fails, include the error text from the side menu. Remove private URLs and never include `data/auth.json`.

## Credits

The [Inter](https://github.com/rsms/inter) typeface is included under the SIL Open Font License 1.1. See `public/inter-LICENSE.txt`.

The photos in the screenshots come from [Lorem Picsum](https://picsum.photos), which serves photos from [Unsplash](https://unsplash.com).

Higgsfield is a trademark of its owner. This project uses the name only to say which service it works with.
