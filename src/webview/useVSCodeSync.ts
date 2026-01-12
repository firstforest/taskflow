import { useState, useEffect, useCallback } from 'react';

export interface FileData {
  id: string;
  path: string;
  name: string;
  content: string;
}

interface VSCodeAPI {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VSCodeAPI;

const vscode = acquireVsCodeApi();

export const useVSCodeSync = () => {
  const [files, setFiles] = useState<FileData[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    vscode.postMessage({ command: 'requestFiles' });

    const handleMessage = (event: MessageEvent) => {
      const message = event.data;
      switch (message.command) {
        case 'syncFiles':
          setFiles(message.files);
          setIsLoading(false);
          break;
        case 'fileChanged':
          setFiles(prev => {
            const exists = prev.find(f => f.id === message.file.id);
            if (exists) {
              return prev.map(f => f.id === message.file.id ? message.file : f);
            }
            return [...prev, message.file];
          });
          break;
        case 'fileDeleted':
          setFiles(prev => prev.filter(f => f.id !== message.fileId));
          break;
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const updateFileContent = useCallback((fileId: string, filePath: string, newContent: string) => {
    setFiles(prev => prev.map(f => f.id === fileId ? { ...f, content: newContent } : f));

    vscode.postMessage({
      command: 'updateFile',
      path: filePath,
      content: newContent
    });
  }, []);

  const openFileInEditor = useCallback((filePath: string, lineNumber?: number) => {
    vscode.postMessage({
      command: 'openFile',
      path: filePath,
      lineNumber
    });
  }, []);

  return { files, setFiles, updateFileContent, openFileInEditor, isLoading };
};
