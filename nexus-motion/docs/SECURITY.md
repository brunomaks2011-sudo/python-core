# Security

NEXUS MOTION runs code: your own, code from an AI model, code in a project somebody sent you, code from plugins. All of it is treated the same way, as if it came from a stranger.

| What | How it is held back |
|---|---|
| Code | Runs in a sandbox: no network, no files, no access to the app or the page |
| Projects | Checked part by part when they are opened. They cannot load anything from another computer |
| AI answers | Tried out in the sandbox first, and always added as one step that can be undone |
| API keys | Encrypted by the system. Never in projects, in the page or in the sandbox |

## Code

Scene scripts, macros, modules, expressions, plugins and everything an AI model writes run in a Web Worker of their own.

- **What the sandbox lacks.** There is no page, no window and no Node. Before any script starts, everything goes that is not on a [short list](../packages/scripting/src/sandbox/lockdown.ts): the language itself, and helpers that only calculate. So there is no `fetch`, no `WebSocket`, no `importScripts`, no storage, no workers, and nothing that browsers will add in the future. `import()` is refused, also when it is hidden in a text.
- **A second fence.** The worker has a policy of its own that allows no connection to anywhere. A script that finds a way around the first fence still cannot send anything.
- **What it gets.** A copy of the project, without the AI history, the style guide, the render queue and the previews of files.
- **What comes back.** Data, not code. It is checked and repaired before it touches the project. A scene script can add layers and settings to its composition. A macro can change compositions. Neither can change files, other scripts, settings or AI data.
- **When it ends.** Every run gets a fresh worker that is thrown away afterwards. It has 10 seconds, then it is stopped. The app stays usable in the meantime. Expressions share a worker that stays. One that takes too long is switched off.

The pages of the app cannot turn text into code at all. Only the sandbox can.

GLSL code runs on the graphics card and can only compute colors. An effect with a mistake lets the picture through. A very expensive one can make the app slow until it is removed.

## Projects from others

Opening a project is safe, whoever made it:

- Its expressions are evaluated and its plugins are loaded, both in the sandbox. Scene scripts and macros do not run by themselves. They run when you run or edit them, when you change one of their controls, or when a module or plugin that they use changes.
- Every value is checked against its type and its limits. What is broken is repaired or left out.
- Media on other computers is never loaded, so a project cannot tell its author that you opened it.
- The desktop app reads the media files that the project names, and only files of a media type.

### Before you give a project away

A project file is readable text. Apart from the picture it holds:

- all scripts, and copies of the plugins it uses
- the AI history: your prompts and the generated code. **AI Hub ▸ History ▸ Clear** empties it
- your style guide for the AI
- names and folders of your media files, on the desktop

It never holds API keys.

## AI services

A request goes straight from your computer to the service that you chose. There is no server of ours in between.

**What is sent:** your request, your style guide, the pictures you attach, and a description of the composition: its settings, layers with their changed values, keyframes and effects, and the names and sizes of files. The code of a script is sent when the request is about it. Media files and their folders are not sent.

**What comes back** is code or data. Texts in your project are marked as data in the request, so that a layer called "ignore your instructions" stays a layer. Should a model be misled all the same, its answer is still only a script in the sandbox.

Requests to OpenAI and Google ask the service not to keep them. Videos from Google are the exception, because they are picked up later. What a service does with your data is up to its own terms.

## API keys

Keys come from two places:

- **Typed into the app**, in **Settings ▸ AI Providers**. The desktop app encrypts them with the key store of the system: Keychain, Credential Manager or Secret Service. Where there is none, and always in a browser, a key is kept in memory until the app closes.
- **Environment variables**, also from a `.env` file next to `package.json`. [`.env.example`](../.env.example) lists them. A key typed into the app wins over the environment.

Claude also works without a key, after `ant auth login`.

Rules that hold everywhere:

- A key is only sent to the server of its service, over https. The key of a compatible server is tied to the host of its address. Plain http is accepted for this computer and private networks only.
- If a service answers with a link to another server, the link is followed without the key.
- Keys are never written to projects, logs or the app's own files. `.env` is ignored by git.

On the desktop, only the main process can read a key. The page asks it to make a request and gets the answer.

In a browser, a key that you type stays in the memory of the page. Keys from the environment stay in the local server, which adds them to requests. That server only answers this computer and its own page.

## The desktop app

- The page runs in Chromium's sandbox, without Node, and is separated from the bridge to the main process.
- Its policy allows no network address, and the main process cancels every request that is not for the app itself.
- The main process checks who is calling and what every argument is. It reads media that you picked or that an opened project uses, opens projects that you picked, and writes where a save dialog said.
- FFmpeg is started with a fixed list of arguments made from checked settings, never through a shell.
- Links open in your browser. An address that the app does not know is shown to you first.
- In the packaged app, the switches that would turn it into a plain Node program are off, and it only runs its own code.

## Hosting the web edition

`npm run build:web` writes a static site to `apps/studio/dist`. The page carries its policy with it. The policy of the sandbox has to come from your web server, as a header of one file:

```
/assets/sandboxWorker-<hash>.js
  Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-eval'
```

Netlify and Cloudflare Pages read it from the file `_headers`, which the build writes for you. For nginx:

```nginx
location ~ ^/assets/sandboxWorker-[\w-]+\.js$ {
  add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'unsafe-eval'";
}
```

Without the header the sandbox still works, but its second fence is missing.

A hosted page has no local server. Visitors type their own keys, and services that do not accept requests from web pages (Replicate, Runway) are not available. Do not put a server with your own keys in front of the public: anyone could use them.

## What it does not protect from

- A script or an AI answer can change your composition in ways you do not like. Undo it, or go back to an earlier version in **File ▸ Version History**.
- The sandbox is as strong as the browser engine that it is made of. Keep the app up to date.
- Services see what you send them.

## Reporting a problem

If you find a way around any of this, please tell the owner of the repository in private, through **Security ▸ Report a vulnerability** on GitHub if it is enabled. Do not open a public issue.

These tests guard what this page says: [`apps/desktop/test`](../apps/desktop/test) (security, secrets, aiHost, output), [`packages/ai/test`](../packages/ai/test) (security, webAccess), [`packages/scripting/test`](../packages/scripting/test) (runtime), [`packages/core/test`](../packages/core/test) (damage), [`apps/studio/test`](../apps/studio/test) (platform).
