import * as vscode from 'vscode';
import * as path from 'path';

export function activate(context: vscode.ExtensionContext) {
  console.log('MarkTime extension is now active!');

  const disposable = vscode.commands.registerCommand('marktime.openTaskFlow', () => {
    TaskFlowPanel.createOrShow(context.extensionUri);
  });

  context.subscriptions.push(disposable);
}

export function deactivate() {}

class TaskFlowPanel {
  public static currentPanel: TaskFlowPanel | undefined;
  private static readonly viewType = 'taskFlow';

  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private _disposables: vscode.Disposable[] = [];

  public static createOrShow(extensionUri: vscode.Uri) {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (TaskFlowPanel.currentPanel) {
      TaskFlowPanel.currentPanel._panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      TaskFlowPanel.viewType,
      'Task Flow',
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')]
      }
    );

    TaskFlowPanel.currentPanel = new TaskFlowPanel(panel, extensionUri);
  }

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
    this._panel = panel;
    this._extensionUri = extensionUri;

    this._panel.webview.html = this._getHtmlForWebview(this._panel.webview);

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    this._panel.webview.onDidReceiveMessage(
      async (message) => {
        switch (message.command) {
          case 'requestFiles':
            await this._sendAllMarkdownFiles();
            return;
          case 'updateFile':
            await this._updateFile(message.path, message.content);
            return;
          case 'openFile':
            await this._openFileInEditor(message.path, message.lineNumber);
            return;
        }
      },
      null,
      this._disposables
    );

    const watcher = vscode.workspace.createFileSystemWatcher('**/*.md');
    watcher.onDidChange((uri) => this._onFileChanged(uri));
    watcher.onDidCreate((uri) => this._onFileCreated(uri));
    watcher.onDidDelete((uri) => this._onFileDeleted(uri));
    this._disposables.push(watcher);

    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.languageId === 'markdown') {
        this._onFileChanged(e.document.uri);
      }
    }, null, this._disposables);
  }

  private async _sendAllMarkdownFiles() {
    const files = await vscode.workspace.findFiles('**/*.md', '**/node_modules/**');
    const fileData = await Promise.all(files.map(async (uri) => {
      const uint8Array = await vscode.workspace.fs.readFile(uri);
      return {
        id: uri.toString(),
        path: uri.fsPath,
        name: path.basename(uri.fsPath),
        content: new TextDecoder().decode(uint8Array)
      };
    }));

    this._panel.webview.postMessage({ command: 'syncFiles', files: fileData });
  }

  private async _updateFile(filePath: string, newContent: string) {
    const uri = vscode.Uri.file(filePath);
    const encoder = new TextEncoder();
    await vscode.workspace.fs.writeFile(uri, encoder.encode(newContent));
  }

  private async _openFileInEditor(filePath: string, lineNumber?: number) {
    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);

    if (lineNumber !== undefined && lineNumber > 0) {
      const position = new vscode.Position(lineNumber - 1, 0);
      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
    }
  }

  private async _onFileChanged(uri: vscode.Uri) {
    try {
      const uint8Array = await vscode.workspace.fs.readFile(uri);
      const content = new TextDecoder().decode(uint8Array);

      this._panel.webview.postMessage({
        command: 'fileChanged',
        file: {
          id: uri.toString(),
          path: uri.fsPath,
          name: path.basename(uri.fsPath),
          content: content
        }
      });
    } catch {
      // File might have been deleted, ignore
    }
  }

  private async _onFileCreated(uri: vscode.Uri) {
    try {
      const uint8Array = await vscode.workspace.fs.readFile(uri);
      const content = new TextDecoder().decode(uint8Array);

      this._panel.webview.postMessage({
        command: 'fileChanged',
        file: {
          id: uri.toString(),
          path: uri.fsPath,
          name: path.basename(uri.fsPath),
          content: content
        }
      });
    } catch {
      // Ignore errors
    }
  }

  private _onFileDeleted(uri: vscode.Uri) {
    this._panel.webview.postMessage({
      command: 'fileDeleted',
      fileId: uri.toString()
    });
  }

  public dispose() {
    TaskFlowPanel.currentPanel = undefined;

    this._panel.dispose();

    while (this._disposables.length) {
      const x = this._disposables.pop();
      if (x) {
        x.dispose();
      }
    }
  }

  private _getHtmlForWebview(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'dist', 'webview.js')
    );

    const nonce = getNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <title>Task Flow</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif; }
    #root { width: 100vw; height: 100vh; }

    /* Tailwind-like utility classes */
    .flex { display: flex; }
    .flex-col { flex-direction: column; }
    .flex-1 { flex: 1 1 0%; }
    .items-center { align-items: center; }
    .items-start { align-items: flex-start; }
    .justify-center { justify-content: center; }
    .justify-between { justify-content: space-between; }
    .gap-1 { gap: 0.25rem; }
    .gap-2 { gap: 0.5rem; }
    .gap-3 { gap: 0.75rem; }
    .shrink-0 { flex-shrink: 0; }
    .min-w-0 { min-width: 0; }
    .min-h-0 { min-height: 0; }
    .overflow-hidden { overflow: hidden; }
    .overflow-y-auto { overflow-y: auto; }
    .overflow-x-auto { overflow-x: auto; }

    .h-screen { height: 100vh; }
    .h-full { height: 100%; }
    .h-10 { height: 2.5rem; }
    .h-2\\/3 { height: 66.666667%; }
    .w-full { width: 100%; }
    .w-6 { width: 1.5rem; }
    .w-10 { width: 2.5rem; }
    .w-1\\/3 { width: 33.333333%; }
    .min-w-\\[250px\\] { min-width: 250px; }
    .min-w-\\[280px\\] { min-width: 280px; }
    .min-w-\\[300px\\] { min-width: 300px; }
    .min-h-\\[32px\\] { min-height: 32px; }
    .max-w-\\[120px\\] { max-width: 120px; }

    .p-1 { padding: 0.25rem; }
    .p-1\\.5 { padding: 0.375rem; }
    .p-2 { padding: 0.5rem; }
    .p-2\\.5 { padding: 0.625rem; }
    .p-4 { padding: 1rem; }
    .p-8 { padding: 2rem; }
    .px-1\\.5 { padding-left: 0.375rem; padding-right: 0.375rem; }
    .px-3 { padding-left: 0.75rem; padding-right: 0.75rem; }
    .px-4 { padding-left: 1rem; padding-right: 1rem; }
    .px-6 { padding-left: 1.5rem; padding-right: 1.5rem; }
    .py-0\\.5 { padding-top: 0.125rem; padding-bottom: 0.125rem; }
    .py-1 { padding-top: 0.25rem; padding-bottom: 0.25rem; }
    .py-1\\.5 { padding-top: 0.375rem; padding-bottom: 0.375rem; }
    .py-2 { padding-top: 0.5rem; padding-bottom: 0.5rem; }
    .py-3 { padding-top: 0.75rem; padding-bottom: 0.75rem; }
    .pt-0\\.5 { padding-top: 0.125rem; }
    .pb-10 { padding-bottom: 2.5rem; }
    .pl-6 { padding-left: 1.5rem; }
    .ml-1 { margin-left: 0.25rem; }
    .ml-2 { margin-left: 0.5rem; }
    .ml-3 { margin-left: 0.75rem; }
    .mb-0\\.5 { margin-bottom: 0.125rem; }
    .mb-1 { margin-bottom: 0.25rem; }
    .mb-2 { margin-bottom: 0.5rem; }
    .mb-3 { margin-bottom: 0.75rem; }
    .mb-4 { margin-bottom: 1rem; }
    .mt-0\\.5 { margin-top: 0.125rem; }
    .mt-1 { margin-top: 0.25rem; }
    .mt-1\\.5 { margin-top: 0.375rem; }
    .mx-auto { margin-left: auto; margin-right: auto; }

    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .text-xs { font-size: 0.75rem; line-height: 1rem; }
    .text-sm { font-size: 0.875rem; line-height: 1.25rem; }
    .text-xl { font-size: 1.25rem; line-height: 1.75rem; }
    .text-\\[10px\\] { font-size: 10px; }
    .text-\\[8px\\] { font-size: 8px; }
    .font-bold { font-weight: 700; }
    .font-semibold { font-weight: 600; }
    .font-medium { font-weight: 500; }
    .font-normal { font-weight: 400; }
    .font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .font-sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    .uppercase { text-transform: uppercase; }
    .lowercase { text-transform: lowercase; }
    .tracking-tight { letter-spacing: -0.025em; }
    .tracking-wider { letter-spacing: 0.05em; }
    .leading-relaxed { line-height: 1.625; }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .whitespace-nowrap { white-space: nowrap; }
    .whitespace-pre-wrap { white-space: pre-wrap; }
    .break-all { word-break: break-all; }
    .line-through { text-decoration: line-through; }
    .select-none { user-select: none; }

    .bg-white { background-color: #ffffff; }
    .bg-gray-50 { background-color: #f9fafb; }
    .bg-gray-50\\/50 { background-color: rgba(249, 250, 251, 0.5); }
    .bg-slate-50 { background-color: #f8fafc; }
    .bg-slate-50\\/50 { background-color: rgba(248, 250, 252, 0.5); }
    .bg-slate-100 { background-color: #f1f5f9; }
    .bg-slate-200 { background-color: #e2e8f0; }
    .bg-indigo-50 { background-color: #eef2ff; }
    .bg-indigo-50\\/50 { background-color: rgba(238, 242, 255, 0.5); }
    .bg-indigo-100 { background-color: #e0e7ff; }
    .bg-indigo-600 { background-color: #4f46e5; }
    .bg-emerald-50 { background-color: #ecfdf5; }
    .bg-emerald-50\\/50 { background-color: rgba(236, 253, 245, 0.5); }
    .bg-emerald-500 { background-color: #10b981; }
    .bg-gray-300 { background-color: #d1d5db; }

    .text-white { color: #ffffff; }
    .text-slate-300 { color: #cbd5e1; }
    .text-slate-400 { color: #94a3b8; }
    .text-slate-500 { color: #64748b; }
    .text-slate-600 { color: #475569; }
    .text-slate-700 { color: #334155; }
    .text-slate-800 { color: #1e293b; }
    .text-gray-400 { color: #9ca3af; }
    .text-indigo-400 { color: #818cf8; }
    .text-indigo-500 { color: #6366f1; }
    .text-indigo-600 { color: #4f46e5; }
    .text-indigo-700 { color: #4338ca; }
    .text-indigo-900 { color: #312e81; }
    .text-emerald-500 { color: #10b981; }

    .border { border-width: 1px; }
    .border-2 { border-width: 2px; }
    .border-b { border-bottom-width: 1px; }
    .border-b-2 { border-bottom-width: 2px; }
    .border-r { border-right-width: 1px; }
    .border-l-4 { border-left-width: 4px; }
    .border-dashed { border-style: dashed; }
    .border-gray-100 { border-color: #f3f4f6; }
    .border-gray-200 { border-color: #e5e7eb; }
    .border-gray-300 { border-color: #d1d5db; }
    .border-slate-50 { border-color: #f8fafc; }
    .border-slate-100 { border-color: #f1f5f9; }
    .border-indigo-100 { border-color: #e0e7ff; }
    .border-indigo-300 { border-color: #a5b4fc; }
    .border-indigo-400 { border-color: #818cf8; }
    .border-indigo-500 { border-color: #6366f1; }
    .border-indigo-500\\/0 { border-color: rgba(99, 102, 241, 0); }
    .border-indigo-600 { border-color: #4f46e5; }
    .border-emerald-100 { border-color: #d1fae5; }
    .border-emerald-500 { border-color: #10b981; }
    .border-b-transparent { border-bottom-color: transparent; }
    .border-b-indigo-500 { border-bottom-color: #6366f1; }

    .rounded { border-radius: 0.25rem; }
    .rounded-md { border-radius: 0.375rem; }
    .rounded-lg { border-radius: 0.5rem; }
    .rounded-xl { border-radius: 0.75rem; }
    .rounded-full { border-radius: 9999px; }

    .shadow-sm { box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05); }

    .z-10 { z-index: 10; }
    .relative { position: relative; }
    .absolute { position: absolute; }
    .left-\\[-17px\\] { left: -17px; }
    .left-\\[-19px\\] { left: -19px; }
    .left-\\[-50px\\] { left: -50px; }
    .left-\\[15px\\] { left: 15px; }
    .top-0 { top: 0; }
    .top-2 { top: 0.5rem; }
    .bottom-0 { bottom: 0; }

    .w-0\\.5 { width: 0.125rem; }
    .w-2\\.5 { width: 0.625rem; }
    .w-3 { width: 0.75rem; }
    .h-2\\.5 { height: 0.625rem; }
    .h-3 { height: 0.75rem; }
    .h-\\[53px\\] { height: 53px; }

    .opacity-0 { opacity: 0; }
    .opacity-60 { opacity: 0.6; }
    .cursor-default { cursor: default; }
    .resize-none { resize: none; }
    .space-y-0 > :not([hidden]) ~ :not([hidden]) { margin-top: 0; }
    .space-y-0\\.5 > :not([hidden]) ~ :not([hidden]) { margin-top: 0.125rem; }
    .space-y-1 > :not([hidden]) ~ :not([hidden]) { margin-top: 0.25rem; }

    .transition-all { transition-property: all; transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1); transition-duration: 150ms; }
    .transition-colors { transition-property: color, background-color, border-color; transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1); transition-duration: 150ms; }
    .transition-opacity { transition-property: opacity; transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1); transition-duration: 150ms; }
    .duration-200 { transition-duration: 200ms; }

    .focus\\:outline-none:focus { outline: 2px solid transparent; outline-offset: 2px; }
    .focus\\:border-indigo-500:focus { border-color: #6366f1; }

    .hover\\:bg-slate-50:hover { background-color: #f8fafc; }
    .hover\\:bg-slate-100:hover { background-color: #f1f5f9; }
    .hover\\:bg-indigo-50:hover { background-color: #eef2ff; }
    .hover\\:bg-indigo-600:hover { background-color: #4f46e5; }
    .hover\\:bg-indigo-700:hover { background-color: #4338ca; }
    .hover\\:text-slate-600:hover { color: #475569; }
    .hover\\:text-slate-700:hover { color: #334155; }
    .hover\\:text-indigo-600:hover { color: #4f46e5; }
    .hover\\:text-white:hover { color: #ffffff; }
    .hover\\:border-indigo-300:hover { border-color: #a5b4fc; }
    .hover\\:shadow-sm:hover { box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05); }
    .hover\\:shadow-md:hover { box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1); }
    .hover\\:opacity-100:hover { opacity: 1; }

    .group:hover .group-hover\\:opacity-100 { opacity: 1; }

    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes pulse { 50% { opacity: .5; } }
    .animate-spin { animation: spin 1s linear infinite; }
    .animate-pulse { animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
