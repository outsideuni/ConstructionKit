<div align="center">

<img src="build/icon.png" width="96" alt="Construction Kit icon">

# Construction Kit

**Plan your app on a whiteboard, sketch its screens, and hand a finished brief to Claude to build it.**

A free, open-source Windows app by Unimotions. No coding skills needed.

[Download](../../releases/latest) · [Setup](#setup) · [First project](#your-first-project) · [FAQ](#faq)

</div>

![Explainer in 30 seconds: you have an idea for an app, put the tools on a whiteboard, sketch the screens and get a finished brief that Claude builds from](docs/explainer.gif)

## What is Construction Kit?

AI can build software, but only as well as you describe it. Construction Kit helps you get from a rough idea to a clear brief.

You put the tools you want to use on a whiteboard, connect them, and draw what your app should look like. Construction Kit turns that into a complete brief, creates a project folder and opens Claude in it.

It is made for:

- **People with app ideas** who do not write code themselves
- **Makers and creators** who collect tools for video, music, voice, images or agents and want to combine them
- **Freelancers and small teams** who want to show a client how an app will feel before it is built

![Whiteboard with tool cards, connections and notes](docs/whiteboard.png)

## How it works

1. **Collect** tools as cards, with what goes in, what comes out, the license and what they run on.
2. **Connect** them on the whiteboard into a workflow and add notes.
3. **Sketch** the screens of your app with ready-made elements.
4. **Click through** a preview that Claude makes from your sketch.
5. **Build it.** Claude opens with your brief and your sketch.

This is what it looks like in the real app:

[![Short video: from an empty project to a finished brief for Claude](docs/demo.gif)](docs/demo.mp4)

<div align="center"><sub>40 seconds, with subtitles, no sound. Click the picture for the sharp version.</sub></div>

![Sketching the screens of an app with ready-made elements](docs/sketch.png)

## What you can do

| Feature | What it does |
| --- | --- |
| **Whiteboard** | Projects with tool cards, notes and labeled connections. Copy a project as a variant to compare ideas. |
| **App sketch** | Draw screens for a phone, tablet, PC window or audio plugin. Buttons, lists, sliders and more are ready to place. |
| **Make it clickable** | Claude turns the sketch into a preview you can click through before anything is built. |
| **Build it** | Writes the brief for you. You can edit every line, then open it in Claude or copy it. |
| **What is missing?** | Looks for gaps in your workflow and suggests matching projects from GitHub. |
| **Chat** | Ask Claude, ChatGPT or Grok about your board, using your own account. Claude can also change the board for you. |
| **Install tools** | Downloads a tool, checks it for viruses and sets it up. |
| **Test lab** | Download software without starting it, have it checked, and try it in the sealed-off Windows Sandbox. |
| **Memory** | Notes the chat should know about you and your projects. You can change or delete every entry. |
| **Your own start scripts** | Put a file named `<tool id>.cmd` into `Construction Kit\start` and the tool gets a **Start** button. The tool id is the file name in `data\tools`. |
| **Backup** | Save all your data to one file and load it again. |

![The finished brief, ready to edit and hand to Claude](docs/build.png)

## Setup

### What you need

| | |
| --- | --- |
| **Required** | Windows 10 or 11 (64-bit) |
| **For the chat, the clickable preview and building** | The [Claude app](https://claude.com/download) or [Claude Code](https://claude.com/claude-code), signed in with your own account |
| **For some tools** | [uv](https://docs.astral.sh/uv/) for Python tools, [Node.js](https://nodejs.org) for Node tools |
| **For the sealed-off test window** | Windows Pro, Enterprise or Education |

The whiteboard, the app sketch and the brief work without any account.

### Install

1. Download `Construction-Kit-Setup.exe` from the [latest release](../../releases/latest).
2. Double-click the file. Windows may show a warning because the file is not signed. In that case, choose **More info**, then **Run anyway**.
3. Construction Kit opens and creates a shortcut on your desktop.

### Connect the AI

1. Install the Claude app or Claude Code and sign in there.
2. Open the chat at the bottom of Construction Kit. If you see **Sign in**, click it.

ChatGPT and Grok are optional. They use the official command-line programs, which you install once in a terminal:

```
winget install OpenAI.Codex
winget install xAI.GrokBuild
```

Then choose ChatGPT or Grok in the chat and click **Sign in**.

## Your first project

The app starts with two example projects and 13 tools, so you can look around right away. To start your own:

1. Click **New project** and give it a name.
2. Drag two or three tools from the bar at the top onto the whiteboard.
3. Drag the dot on the right edge of a card onto the next card to connect them.
4. Click **Draw app sketch** and choose a size. Click an element, then click on the page to place it.
5. Click **Build it** and say what goes in and what should come out.
6. Read the brief, change what you like and click **Build with Claude**.

## Your data and privacy

- Your projects, tools and sketches **stay on your PC**, in `%USERPROFILE%\Construction Kit`. Projects you build are in the `projects` folder there.
- There is no Construction Kit account, no tracking and no server of ours.
- When you ask an AI, it receives your question, the content of your board, your tool collection with test notes, your memory entries and basic facts about your PC (processor, memory, graphics card).
- The app also contacts GitHub (searches, downloads, a daily check for new versions) and Google Fonts (the typeface).
- Updates are only announced. Nothing is downloaded or installed without your click.
- The clickable preview is code written by an AI. It runs in a sealed-off window without internet and without access to your files.

## FAQ

**Does it cost anything?**
Construction Kit is free. For the AI features you use your own account with Claude, ChatGPT or Grok, and the prices and limits of those services apply.

**Do I have to be able to code?**
No. You describe and draw, and Claude writes the code.

**Why does Windows warn me during installation?**
Windows warns about programs without a paid signature. The full source code is here, so you can also build the installer yourself.

**The chat says Claude is not set up. What now?**
Install the Claude app or Claude Code, sign in there and restart Construction Kit.

**Does it run on a Mac or Linux?**
Not at the moment.

**How do I uninstall it?**
In the Windows settings under **Apps**. Your projects stay on your PC until you delete the folder above.

## For developers

You need [Node.js](https://nodejs.org) 22.12 or later.

```
npm install
npm start                    start the app
npm test                     check storage, rules, examples and AI connection
npm run test:app             use the real app in a throwaway folder
npm run test:first-start     first start for new users
npm run dist                 build the installer into dist/
```

<details>
<summary>Folder structure</summary>

| Folder | Content |
| --- | --- |
| `app/` | User interface. `desktop.js` connects it to the PC |
| `src/main.js` | Window, menus, services |
| `src/store.js` | Storage and backup |
| `src/rules.js` | Which programs and folders the interface may use |
| `src/claude.js` | Connection to Claude Code |
| `src/build.js`, `src/preview.js`, `src/launch.js`, `src/update.js` | Build it, clickable preview, start tools, update note |
| `examples.json` | Example projects and starter tools |
| `helpers/` | PowerShell helpers for installing and the test lab |

</details>

<details>
<summary>Publishing a new version</summary>

1. Raise `version` in `package.json`.
2. Run `npm run dist`. The app reads the address of the repo from the git remote `origin`.
3. Create a GitHub release with the tag `v` plus the version number and attach `Construction-Kit-Setup.exe`.

</details>

## Contributing

Found a bug or have an idea? Open an [issue](../../issues). Say what you did, what happened and which version you use (menu **Help**). Pull requests are welcome.

## License

[MIT](LICENSE) © 2026 Unimotions. You may use, change and share Construction Kit, also commercially. The tools you install through the app have their own licenses.

Construction Kit is an independent project and is not affiliated with Anthropic, OpenAI or xAI.
