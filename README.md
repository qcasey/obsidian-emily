# Obsidian Sample Plugin

This is a sample plugin for Obsidian (https://obsidian.md).

This project uses TypeScript to provide type checking and documentation.
The repo depends on the latest plugin API (obsidian.d.ts) in TypeScript Definition format, which contains TSDoc comments describing what it does.

This sample plugin demonstrates some of the basic functionality the plugin API can do.
- Adds a ribbon icon, which shows a Notice when clicked.
- Adds a command "Open modal (simple)" which opens a Modal.
- Adds a plugin setting tab to the settings page.
- Registers a global click event and output 'click' to the console.
- Registers a global interval which logs 'setInterval' to the console.

## First time developing plugins?

Quick starting guide for new plugin devs:

- Check if [someone already developed a plugin for what you want](https://obsidian.md/plugins)! There might be an existing plugin similar enough that you can partner up with.
- Make a copy of this repo as a template with the "Use this template" button (login to GitHub if you don't see it).
- Clone your repo to a local development folder. For convenience, you can place this folder in your `.obsidian/plugins/your-plugin-name` folder.
- Install NodeJS, then run `npm i` in the command line under your repo folder.
- Run `npm run dev` to compile your plugin from `main.ts` to `main.js`.
- Make changes to `main.ts` (or create new `.ts` files). Those changes should be automatically compiled into `main.js`.
- Reload Obsidian to load the new version of your plugin.
- Enable plugin in settings window.
- For updates to the Obsidian API run `npm update` in the command line under your repo folder.

## Releasing new releases

- Update your `manifest.json` with your new version number, such as `1.0.1`, and the minimum Obsidian version required for your latest release.
- Update your `versions.json` file with `"new-plugin-version": "minimum-obsidian-version"` so older versions of Obsidian can download an older version of your plugin that's compatible.
- Create new GitHub release using your new version number as the "Tag version". Use the exact version number, don't include a prefix `v`. See here for an example: https://github.com/obsidianmd/obsidian-sample-plugin/releases
- Upload the files `manifest.json`, `main.js`, `styles.css` as binary attachments. Note: The manifest.json file must be in two places, first the root path of your repository and also in the release.
- Publish the release.

> You can simplify the version bump process by running `npm version patch`, `npm version minor` or `npm version major` after updating `minAppVersion` manually in `manifest.json`.
> The command will bump version in `manifest.json` and `package.json`, and add the entry for the new version to `versions.json`

## Adding your plugin to the community plugin list

- Check the [plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines).
- Publish an initial version.
- Make sure you have a `README.md` file in the root of your repo.
- Make a pull request at https://github.com/obsidianmd/obsidian-releases to add your plugin.

## How to use

- Clone this repo.
- Make sure your NodeJS is at least v16 (`node --version`).
- `npm i` or `yarn` to install dependencies.
- `npm run dev` to start compilation in watch mode.

## Manually installing the plugin

- Copy over `main.js`, `styles.css`, `manifest.json` to your vault `VaultFolder/.obsidian/plugins/your-plugin-id/`.

## Improve code quality with eslint
- [ESLint](https://eslint.org/) is a tool that analyzes your code to quickly find problems. You can run ESLint against your plugin to find common bugs and ways to improve your code. 
- This project already has eslint preconfigured, you can invoke a check by running`npm run lint`
- Together with a custom eslint [plugin](https://github.com/obsidianmd/eslint-plugin) for Obsidan specific code guidelines.
- A GitHub action is preconfigured to automatically lint every commit on all branches.

## Funding URL

You can include funding URLs where people who use your plugin can financially support it.

The simple way is to set the `fundingUrl` field to your link in your `manifest.json` file:

```json
{
    "fundingUrl": "https://buymeacoffee.com"
}
```

If you have multiple URLs, you can also do:

```json
{
    "fundingUrl": {
        "Buy Me a Coffee": "https://buymeacoffee.com",
        "GitHub Sponsor": "https://github.com/sponsors",
        "Patreon": "https://www.patreon.com/"
    }
}
```

## Todoist completed-task export

Off by default. When enabled in **Settings → Emily → Todoist**, the plugin writes
the tasks you completed on a given day to their own note, e.g.
`Journal/2026/2026-09-10-todoist.md`.

- **What is sent, and where.** Only your Todoist API token, to
  `api.todoist.com`, to read your completed tasks and project names. Nothing
  from the vault is uploaded.
- **The token** is stored unencrypted in this plugin's `data.json`, like any
  other setting. Get one from Todoist → **Settings → Integrations → Developer**.
- **When it fetches.** Lazily: opening a daily note, or scrolling a day into
  the infinite journal. That fetches the day itself and, in one extra request
  at most every 10 minutes, the last 14 days (today included) that have a
  daily note, so tasks completed after a day was last opened still land. An
  older day is fetched once and not again while its export note exists.
  Nothing runs on startup or on a timer.
- **Catching up.** **Fetch previous days** exports everything from a given date
  through today in one go, a few requests rather than one per day.
- **Your notes are safe.** The export only writes notes carrying its own
  `emily-todoist: true` frontmatter. A note you wrote at the same path is left
  untouched. Days with no completed tasks don't create a note.
- **Linked to the day.** Each export note's title links to that day's daily
  note, so it shows up in the daily note's backlinks. A backlinks plugin that
  shows the block around each link, like Better Backlinks, shows the whole
  task list there.

## AI image renaming

Off by default. When **Settings → Emily → Images → Use AI to rename imported
images** is on, an image you paste or drop into a note gets a short descriptive
name (e.g. `Receipt from corner bakery.png`) in place of `Pasted image 2026…`
or `IMG_1234`. Links to it are updated.

- **What is sent, and where.** A copy of the image, downscaled to at most
  1024px, to the AI set up in the **Fava client** plugin: the Anthropic API
  (`api.anthropic.com`, model `claude-haiku-5-5`) when its provider is Claude,
  the server and model given there when it's OpenAI-compatible (OpenAI itself,
  a LiteLLM or OpenRouter gateway, LM Studio, an Ollama server's `/v1`), or
  your own Ollama server otherwise. Nothing else from the vault is sent.
  Emily stores no key of its own; it uses Fava client's.
- **Which images.** Only images with a generic name (`Pasted image…`, `IMG_…`,
  `Screenshot…`, `PXL_…`, bare numbers) that appear while you're editing the
  note that links them. Images arriving through sync are left alone.

## Snippet embeds

Give an embed the alias `...` to show one line of its target that trails off, instead of the whole thing:

```md
- [ ] ![[#^335ced|...]]
![[Some note#A heading|...]]
```

Typing `!![[#^335ced]]` is a shortcut: it's rewritten to the alias form once the cursor leaves the brackets.

A block shows its first line, a heading shows the first line under it, and a note shows its first line. The arrow at the end of the line opens the source. This is done with CSS on Obsidian's own embed, so it works in Live Preview and reading mode.

## API Documentation

See https://docs.obsidian.md
