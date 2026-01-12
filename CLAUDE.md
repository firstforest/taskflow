# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

MarkTime is a VS Code extension that provides Markdown-based task scheduling with timeline visualization. It reads tasks from `.md` files in the workspace and displays them in a React-based webview panel.

## Build Commands

```bash
npm run compile        # Type check + lint + build (extension + webview)
npm run watch          # Watch mode for development (parallel esbuild + tsc)
npm run lint           # Run ESLint on src/
npm run check-types    # TypeScript type checking only
npm run test           # Run VS Code extension tests
npm run package        # Production build
```

To debug the extension in VS Code, press F5 (uses `.vscode/launch.json` which runs the `watch` task first).

## Architecture

The extension follows VS Code's dual-process architecture:

**Extension Host (Backend)** - `src/extension.ts`
- Node.js process with access to VS Code APIs
- Registers command `marktime.openTaskFlow` to open the panel
- `TaskFlowPanel` class manages the webview lifecycle
- Watches all `.md` files via `vscode.workspace.createFileSystemWatcher`
- Handles message commands: `requestFiles`, `updateFile`, `openFile`
- Syncs file changes bidirectionally with the webview

**Webview (Frontend)** - `src/webview/`
- React 18 application bundled as IIFE for browser
- `TaskScheduler.tsx` - Main component containing task parsing, scheduling logic, and timeline UI
- `useVSCodeSync.ts` - Custom hook that communicates with extension host via `postMessage`

**Build System** - `esbuild.js`
- Two separate builds: extension (CommonJS/Node) and webview (IIFE/browser)
- Both output to `dist/`

**Message Protocol** between extension and webview:
- `requestFiles` - Webview requests all markdown files
- `syncFiles` - Extension sends all files to webview
- `fileChanged` / `fileDeleted` - Extension notifies webview of file system changes
- `updateFile` - Webview requests file write
- `openFile` - Webview requests to open file in editor at specific line

## Task Format

Tasks in markdown files follow this format:
```markdown
- [ ] Task description @30m ^blockid
- [ ] Fixed time task @09:00-10:00 ^blockid
- [x] Completed task @1h ^blockid
```

- `@Nm` or `@Nh` - Duration estimate
- `@HH:MM-HH:MM` - Fixed time slot
- `^blockid` - Unique block identifier for cross-file linking
