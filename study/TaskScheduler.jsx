import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Clock, RotateCcw, Copy, CheckCircle2, Circle, ArrowRight, Edit3, List, Plus, FileText, FolderOpen, RefreshCw, Link, ChevronDown, Check } from 'lucide-react';

/**
 * ユーティリティ: 分を "HH:MM" 形式の文字列に変換
 */
const minutesToTimeStr = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
};

/**
 * ユーティリティ: "HH:MM" 文字列を分（0:00からの経過分数）に変換
 */
const timeStrToMinutes = (str) => {
  if (!str) return 0;
  const [h, m] = str.split(':').map(Number);
  return h * 60 + m;
};

/**
 * ユーティリティ: 分数を "1h 30m" のような形式に
 */
const formatDuration = (mins) => {
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${mins}m`;
};

/**
 * ランダムな短いブロックIDを生成 (例: ^a1b2)
 */
const generateBlockId = () => {
  return '^' + Math.random().toString(36).substring(2, 8);
};

/**
 * タスク行から情報を抽出するパーサー
 * 文字列一致ではなく、Block ID (^xxxxxx) を優先して抽出する
 */
const parseLineDeep = (line) => {
  const trimmed = line.trim();
  const taskMatch = trimmed.match(/^- \s*\[(x| )\]\s*(.+)/);
  
  if (!taskMatch) return null;

  const isChecked = taskMatch[1] === 'x';
  const contentBody = taskMatch[2]; // チェックボックス以降の全文

  // Block IDの抽出 (行末にある ^英数字)
  // 例: "タスク名 @30m ^abc123" -> id: "^abc123"
  const idMatch = contentBody.match(/\s(\^[a-z0-9]+)$/);
  const blockId = idMatch ? idMatch[1] : null;

  // 純粋なコンテンツ（IDと時間タグを除去）
  let pureContent = contentBody;
  if (blockId) {
    pureContent = pureContent.replace(blockId, '').trim();
  }
  // 時間タグ除去
  pureContent = pureContent
    .replace(/@\d{1,2}:\d{2}-\d{1,2}:\d{2}/g, '')
    .replace(/@(\d+(?:\.\d+)?)(m|h)/g, '')
    .trim();

  return {
    isTask: true,
    isChecked,
    contentBody,
    pureContent,
    blockId,
    fullLine: line
  };
};

// サンプルファイルデータ
const INITIAL_FILES = [
  {
    id: 'inbox',
    name: 'Inbox.md',
    content: `- [ ] 経費精算
- [ ] 電球を交換する
- [ ] 歯医者の予約
- [ ] ふるさと納税の手続き`
  },
  {
    id: 'project-a',
    name: 'Project-A.md',
    content: `# Project A 開発タスク
- [ ] 要件定義書の更新 @45m
- [ ] DB設計の見直し
- [ ] 認証周りのAPI実装 @2h
- [ ] フロントエンド結合テスト`
  },
  {
    id: 'learning',
    name: 'Learning.md',
    content: `- [ ] Reactの新しいドキュメントを読む @30m
- [ ] Rustのチュートリアルを進める @1h`
  }
];

const DEFAULT_TODAY_TEMPLATE = `# Today's Plan
開始: 09:00

- [x] 朝会（固定） @09:30-10:00
`;

export default function App() {
  const [files, setFiles] = useState(INITIAL_FILES);
  const [activeFileId, setActiveFileId] = useState('inbox');
  const [todayText, setTodayText] = useState(DEFAULT_TODAY_TEMPLATE);
  const [timeline, setTimeline] = useState([]);
  const [config, setConfig] = useState({ start: 9 * 60, end: 18 * 60 });
  const [isSourceEditing, setIsSourceEditing] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  const activeFile = files.find(f => f.id === activeFileId) || files[0];

  const activeFileLines = useMemo(() => {
    return activeFile.content.split('\n');
  }, [activeFile.content]);

  const updateActiveFileContent = (newContent) => {
    setFiles(prev => prev.map(f => f.id === activeFileId ? { ...f, content: newContent } : f));
  };

  // --------------------------------------------------------------------------
  // 追加機能: 全ファイルからのタスク収集 & 管理
  // --------------------------------------------------------------------------

  // 全ファイルから未完了タスクを抽出
  const allAvailableTasks = useMemo(() => {
    const tasks = [];
    files.forEach(file => {
      file.content.split('\n').forEach((line, idx) => {
        const parsed = parseLineDeep(line);
        // 未完了タスクのみ対象、かつ完了済み(x)は除外
        if (parsed && parsed.isTask && !parsed.isChecked) {
          tasks.push({
            fileId: file.id,
            fileName: file.name,
            lineContent: line,
            lineIndex: idx,
            pureContent: parsed.pureContent,
            blockId: parsed.blockId
          });
        }
      });
    });
    return tasks;
  }, [files]);

  // Todayのパース（Timeline表示用）
  const parsedTasks = useMemo(() => {
    const lines = todayText.split('\n');
    const tasks = [];
    let startTimeConfig = 9 * 60;

    lines.forEach((line, index) => {
      const trimmed = line.trim();
      const configMatch = trimmed.match(/^開始[:：]\s*(\d{1,2}:\d{2})/);
      if (configMatch) {
        startTimeConfig = timeStrToMinutes(configMatch[1]);
        return;
      }

      // parseLineDeepを使って情報を抽出
      const parsed = parseLineDeep(line);
      
      if (parsed) {
        let content = parsed.contentBody;
        
        // 表示用にIDを除去
        if (parsed.blockId) {
          content = content.replace(parsed.blockId, '').trim();
        }

        let duration = 30; 
        let fixedStart = null;
        let fixedEnd = null;
        let type = 'flexible';

        // 固定時間の解析
        const fixedTimeMatch = content.match(/@(\d{1,2}:\d{2})-(\d{1,2}:\d{2})/);
        if (fixedTimeMatch) {
          fixedStart = timeStrToMinutes(fixedTimeMatch[1]);
          fixedEnd = timeStrToMinutes(fixedTimeMatch[2]);
          duration = fixedEnd - fixedStart;
          type = 'fixed';
          content = content.replace(fixedTimeMatch[0], '').trim();
        } else {
          // 所要時間の解析
          const durationMatch = content.match(/@(\d+(?:\.\d+)?)(m|h)/);
          if (durationMatch) {
            const val = parseFloat(durationMatch[1]);
            const unit = durationMatch[2];
            duration = unit === 'h' ? val * 60 : val;
            type = 'flexible';
            content = content.replace(durationMatch[0], '').trim();
          }
        }

        tasks.push({
          id: index, // 表示用のIndex ID
          blockId: parsed.blockId, // 同期用のBlock ID
          originalLine: line,
          content: content.trim(),
          isCompleted: parsed.isChecked,
          duration,
          fixedStart,
          fixedEnd,
          type
        });
      }
    });

    setConfig(prev => ({ ...prev, start: startTimeConfig }));
    return tasks;
  }, [todayText]);

  // TodayにあるタスクのID集合（重複表示防止用）
  const todayBlockIds = useMemo(() => {
    return new Set(parsedTasks.map(t => t.blockId).filter(Boolean));
  }, [parsedTasks]);


  /**
   * 左カラム用のタスクPick (Active Fileから)
   */
  const copyTaskToToday = (lineContent, lineIndex) => {
    const parsed = parseLineDeep(lineContent);
    if (!parsed) return;

    let lineToCopy = lineContent;
    let newBlockId = parsed.blockId;

    if (!newBlockId) {
      newBlockId = generateBlockId();
      lineToCopy = `${lineContent.trim()} ${newBlockId}`;
      const newSourceLines = [...activeFileLines];
      newSourceLines[lineIndex] = lineToCopy;
      updateActiveFileContent(newSourceLines.join('\n'));
    }

    setTodayText(prev => {
      const prefix = (prev && !prev.endsWith('\n')) ? '\n' : '';
      return prev + prefix + lineToCopy;
    });
  };

  /**
   * 下部リスト用のタスクPick (任意のファイルから)
   */
  const copyTaskFromListToToday = (task) => {
    let lineToCopy = task.lineContent;
    let newBlockId = task.blockId;

    // IDがなければ発行してファイル更新
    if (!newBlockId) {
      newBlockId = generateBlockId();
      lineToCopy = `${task.lineContent.trim()} ${newBlockId}`;
      
      setFiles(prev => prev.map(f => {
        if (f.id === task.fileId) {
          const lines = f.content.split('\n');
          // 内容が一致しているか確認して更新（行ズレ防止の簡易チェック）
          if (lines[task.lineIndex] && lines[task.lineIndex].includes(task.pureContent)) {
             lines[task.lineIndex] = lineToCopy;
             return { ...f, content: lines.join('\n') };
          }
        }
        return f;
      }));
    }

    setTodayText(prev => {
      const prefix = (prev && !prev.endsWith('\n') && prev.length > 0) ? '\n' : '';
      return prev + prefix + lineToCopy;
    });
  };

  /**
   * [Today -> Files] 同期ロジック
   */
  const syncTodayToFiles = useCallback((currentTodayText) => {
    // Filesからの同期中は実行しない（無限ループ防止）
    // ただし、useEffectの依存関係で制御されているため、ここでは簡易的なフラグ管理は行わない
    // setIsSyncing(true) はUI表示用として使用
    
    // 1. Todayのタスクを解析
    const updatesById = new Map(); // ID -> fullLine
    const updatesByContent = new Map(); // Content -> fullLine (fallback用)

    currentTodayText.split('\n').forEach(line => {
      const parsed = parseLineDeep(line);
      if (parsed) {
        if (parsed.blockId) {
          updatesById.set(parsed.blockId, line);
        } else {
          updatesByContent.set(parsed.pureContent, line);
        }
      }
    });

    if (updatesById.size === 0 && updatesByContent.size === 0) {
      return;
    }

    // 2. 全ファイルを走査して更新
    setFiles(prevFiles => {
      let hasGlobalChanges = false;

      const newFiles = prevFiles.map(file => {
        const fileLines = file.content.split('\n');
        let hasFileChanges = false;

        const newLines = fileLines.map(line => {
          const parsed = parseLineDeep(line);
          if (!parsed) return line;

          let newContent = null;

          if (parsed.blockId && updatesById.has(parsed.blockId)) {
            newContent = updatesById.get(parsed.blockId);
          } 
          else if (!parsed.blockId && updatesByContent.has(parsed.pureContent)) {
            newContent = updatesByContent.get(parsed.pureContent);
          }

          if (newContent && line.trim() !== newContent.trim()) {
            hasFileChanges = true;
            return newContent;
          }
          return line;
        });

        if (hasFileChanges) {
          hasGlobalChanges = true;
          return { ...file, content: newLines.join('\n') };
        }
        return file;
      });

      if (hasGlobalChanges) {
        setIsSyncing(true);
        setTimeout(() => setIsSyncing(false), 600);
        return newFiles;
      } else {
        return prevFiles;
      }
    });
  }, []);

  /**
   * [Files -> Today] 同期ロジック (NEW)
   * Sourceの変更をTodayに反映する
   */
  const syncFilesToToday = useCallback((currentFiles) => {
    setTodayText(prevTodayText => {
      let hasChanges = false;
      const todayLines = prevTodayText.split('\n');
      
      // 1. 最新のファイル群から ID -> Line のマップを作成
      const sourceTaskMap = new Map();
      currentFiles.forEach(file => {
        file.content.split('\n').forEach(line => {
          const parsed = parseLineDeep(line);
          if (parsed && parsed.blockId) {
            sourceTaskMap.set(parsed.blockId, line);
          }
        });
      });

      // 2. Todayの行を走査し、IDが一致するものがあれば最新の内容で更新
      const newTodayLines = todayLines.map(line => {
        const parsed = parseLineDeep(line);
        if (parsed && parsed.blockId && sourceTaskMap.has(parsed.blockId)) {
          const newContent = sourceTaskMap.get(parsed.blockId);
          // 内容が異なれば更新
          if (line.trim() !== newContent.trim()) {
            hasChanges = true;
            return newContent;
          }
        }
        return line;
      });

      if (hasChanges) {
        setIsSyncing(true);
        setTimeout(() => setIsSyncing(false), 600);
        return newTodayLines.join('\n');
      }
      return prevTodayText;
    });
  }, []);


  // TodayTextが変更されたら [Today -> Files] 同期を実行
  useEffect(() => {
    const timer = setTimeout(() => {
      syncTodayToFiles(todayText);
    }, 1000);

    return () => clearTimeout(timer);
  }, [todayText, syncTodayToFiles]);

  // Filesが変更されたら [Files -> Today] 同期を実行 (NEW)
  useEffect(() => {
    const timer = setTimeout(() => {
      syncFilesToToday(files);
    }, 1000); // Today側への反映も少し遅延させて入力干渉を防ぐ

    return () => clearTimeout(timer);
  }, [files, syncFilesToToday]);


  // スケジューリングロジック
  useEffect(() => {
    const scheduledItems = [];
    let currentTime = config.start;

    const fixedTasks = parsedTasks.filter(t => t.type === 'fixed').sort((a, b) => a.fixedStart - b.fixedStart);
    const flexibleTasks = parsedTasks.filter(t => t.type === 'flexible');
    const placedFixedTaskIds = new Set();
    let flexIndex = 0;
    const MAX_TIME = 24 * 60 + 60 * 5; 

    while (flexIndex < flexibleTasks.length && currentTime < MAX_TIME) {
      const currentTask = flexibleTasks[flexIndex];
      const nextFixed = fixedTasks.find(t => t.fixedEnd > currentTime && !placedFixedTaskIds.has(t.id));

      if (nextFixed) {
        if (currentTime >= nextFixed.fixedStart) {
          scheduledItems.push({ ...nextFixed, start: nextFixed.fixedStart, end: nextFixed.fixedEnd, isGap: false });
          placedFixedTaskIds.add(nextFixed.id);
          currentTime = nextFixed.fixedEnd;
          continue;
        }
        const gap = nextFixed.fixedStart - currentTime;
        if (gap >= currentTask.duration) {
          scheduledItems.push({ ...currentTask, start: currentTime, end: currentTime + currentTask.duration, isGap: false });
          currentTime += currentTask.duration;
          flexIndex++;
        } else {
          if (gap > 0) {
            scheduledItems.push({ id: `gap-${currentTime}`, content: 'Free Time', start: currentTime, end: nextFixed.fixedStart, duration: gap, type: 'gap', isGap: true });
          }
          currentTime = nextFixed.fixedStart;
        }
      } else {
        scheduledItems.push({ ...currentTask, start: currentTime, end: currentTime + currentTask.duration, isGap: false });
        currentTime += currentTask.duration;
        flexIndex++;
      }
    }

    fixedTasks.forEach(ft => {
      if (!placedFixedTaskIds.has(ft.id)) {
        if (ft.fixedStart > currentTime) {
           scheduledItems.push({ id: `gap-${currentTime}`, content: 'Free Time', start: currentTime, end: ft.fixedStart, duration: ft.fixedStart - currentTime, type: 'gap', isGap: true });
        }
        scheduledItems.push({ ...ft, start: ft.fixedStart, end: ft.fixedEnd, isGap: false });
        placedFixedTaskIds.add(ft.id);
        if (ft.fixedEnd > currentTime) currentTime = ft.fixedEnd;
      }
    });

    scheduledItems.sort((a, b) => a.start - b.start);
    setTimeline(scheduledItems);
  }, [parsedTasks, config.start]);

  const handleCopy = () => {
    const text = timeline
      .filter(t => !t.isGap)
      .map(t => `${minutesToTimeStr(t.start)} - ${minutesToTimeStr(t.end)} : ${t.content}`)
      .join('\n');
    navigator.clipboard.writeText(text);
  };

  const resetAll = () => {
    setFiles(INITIAL_FILES);
    setTodayText(DEFAULT_TODAY_TEMPLATE);
  };

  return (
    <div className="flex flex-col h-screen bg-gray-50 text-slate-800 font-sans">
      <header className="flex items-center justify-between px-6 py-3 bg-white border-b border-gray-200 shadow-sm z-10 shrink-0">
        <div className="flex items-center gap-2">
          <div className="bg-indigo-600 p-1.5 rounded-lg text-white"><Clock size={20} /></div>
          <h1 className="text-xl font-bold text-slate-800 tracking-tight">Task Flow <span className="text-xs font-normal text-slate-400 ml-2">with Block Sync</span></h1>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={resetAll} className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-md transition-colors"><RotateCcw size={16} /> リセット</button>
          <button onClick={handleCopy} className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-md shadow-sm transition-colors"><Copy size={16} /> コピー</button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Column 1: Source Files */}
        <div className="w-1/3 flex flex-col border-r border-gray-200 bg-white min-w-[280px]">
          <div className="flex items-center bg-slate-100 border-b border-gray-200 overflow-x-auto no-scrollbar">
            {files.map(file => (
              <button
                key={file.id}
                onClick={() => setActiveFileId(file.id)}
                className={`flex items-center gap-2 px-4 py-3 text-xs font-medium border-r border-gray-200 whitespace-nowrap transition-colors ${activeFileId === file.id ? 'bg-white text-indigo-600 border-b-2 border-b-indigo-500' : 'bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-700 border-b-2 border-b-transparent'}`}
              >
                {file.id === 'inbox' ? <FolderOpen size={14} /> : <FileText size={14} />}
                {file.name}
              </button>
            ))}
            <button className="px-3 py-3 text-slate-400 hover:text-indigo-600 transition-colors"><Plus size={14} /></button>
          </div>

          <div className="px-4 py-2 bg-slate-50 border-b border-gray-100 flex items-center justify-between shrink-0 h-10">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Source View</span>
            <button onClick={() => setIsSourceEditing(!isSourceEditing)} className={`p-1 rounded ${isSourceEditing ? 'text-indigo-600 bg-indigo-50' : 'text-slate-400 hover:text-slate-600'}`}>
              {isSourceEditing ? <List size={14} /> : <Edit3 size={14} />}
            </button>
          </div>
          
          <div className="flex-1 overflow-y-auto relative">
            {isSourceEditing ? (
              <textarea
                value={activeFile.content}
                onChange={(e) => updateActiveFileContent(e.target.value)}
                className="w-full h-full p-4 resize-none focus:outline-none font-mono text-sm leading-relaxed text-slate-700 bg-white"
                spellCheck="false"
              />
            ) : (
              <div className="p-2 space-y-0.5">
                {activeFileLines.map((line, idx) => {
                  const parsed = parseLineDeep(line);
                  return (
                    <div key={idx} className="group flex items-start gap-2 p-1.5 rounded hover:bg-slate-50 min-h-[32px]">
                      <div className="w-6 shrink-0 flex justify-center pt-0.5">
                        {parsed && parsed.isTask && (
                          <button 
                            onClick={() => copyTaskToToday(line, idx)}
                            className="opacity-0 group-hover:opacity-100 text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 p-1 rounded transition-all"
                            title="今日の予定に引用（ID付与）"
                          >
                            <ArrowRight size={14} />
                          </button>
                        )}
                      </div>
                      <div className="flex-1 font-mono text-sm text-slate-700 break-all leading-relaxed whitespace-pre-wrap">
                        {line}
                        {parsed?.blockId && <span className="text-slate-300 text-[10px] ml-1 select-none">{parsed.blockId}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Column 2: Today's Plan & Task Suggestions */}
        <div className="w-1/3 flex flex-col border-r border-gray-200 bg-white min-w-[250px]">
          {/* Top: Editor */}
          <div className="flex flex-col h-2/3 border-b border-gray-200">
            <div className="px-4 py-2 bg-indigo-50/50 border-b border-indigo-100 flex items-center justify-between shrink-0 h-[53px]"> 
              <div>
                <div className="text-xs font-bold text-indigo-900 uppercase tracking-wider flex items-center gap-1">
                  Today's Plan
                  <span className="px-1.5 py-0.5 bg-indigo-100 text-indigo-700 rounded text-[10px] font-normal lowercase flex items-center gap-1">
                    <Link size={8} /> Linked
                  </span>
                </div>
                <div className="text-[10px] text-indigo-400 font-mono mt-0.5">Edits sync via Block ID (^xxxx)</div>
              </div>
              {isSyncing && (
                <div className="flex items-center gap-1.5 text-[10px] text-indigo-500 font-medium animate-pulse">
                    <RefreshCw size={10} className="animate-spin" />
                    Syncing...
                </div>
              )}
            </div>
            <textarea
              value={todayText}
              onChange={(e) => setTodayText(e.target.value)}
              className="flex-1 w-full p-4 resize-none focus:outline-none font-mono text-sm leading-relaxed text-slate-700 bg-white border-l-4 border-indigo-500/0 focus:border-indigo-500 transition-colors"
              placeholder="- [ ] Pick tasks from below or left..."
              spellCheck="false"
            />
          </div>

          {/* Bottom: Available Tasks List */}
          <div className="flex-1 flex flex-col bg-slate-50 min-h-0">
             <div className="px-4 py-2 bg-slate-100 border-b border-gray-200 flex items-center justify-between shrink-0">
                <div className="text-xs font-semibold text-slate-600 flex items-center gap-2">
                   Available Tasks
                   <span className="bg-slate-200 text-slate-500 px-1.5 py-0.5 rounded-full text-[10px]">{allAvailableTasks.filter(t => !todayBlockIds.has(t.blockId)).length}</span>
                </div>
                <ChevronDown size={14} className="text-slate-400" />
             </div>
             <div className="flex-1 overflow-y-auto p-2">
                {allAvailableTasks.length === 0 ? (
                  <div className="p-4 text-center text-slate-400 text-xs">すべてのファイルにタスクがありません</div>
                ) : (
                  <div className="space-y-1">
                    {allAvailableTasks.map((task, idx) => {
                      const isAdded = task.blockId && todayBlockIds.has(task.blockId);
                      return (
                        <div key={`${task.fileId}-${idx}`} className={`group flex items-start gap-2 p-2 rounded-lg border transition-all ${isAdded ? 'bg-slate-100 border-slate-100 opacity-60' : 'bg-white border-gray-200 hover:border-indigo-300 hover:shadow-sm'}`}>
                          <div className="flex-1 min-w-0">
                             <div className="text-xs font-medium text-slate-700 truncate mb-0.5">{task.pureContent}</div>
                             <div className="flex items-center gap-2 text-[10px] text-slate-400">
                                <span className="flex items-center gap-1 bg-slate-100 px-1.5 rounded text-slate-500 max-w-[120px] truncate">
                                  <FileText size={8} /> {task.fileName}
                                </span>
                                {task.blockId && <span>ID:{task.blockId}</span>}
                             </div>
                          </div>
                          <button 
                            onClick={() => !isAdded && copyTaskFromListToToday(task)}
                            disabled={isAdded}
                            className={`p-1.5 rounded-md transition-colors shrink-0 ${
                              isAdded 
                                ? 'text-emerald-500 bg-emerald-50 cursor-default' 
                                : 'text-slate-400 hover:text-white hover:bg-indigo-600 bg-slate-50'
                            }`}
                            title={isAdded ? "追加済み" : "Todayに追加"}
                          >
                            {isAdded ? <Check size={14} /> : <Plus size={14} />}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
             </div>
          </div>
        </div>

        {/* Column 3: Timeline */}
        <div className="w-1/3 flex flex-col bg-slate-50/50 min-w-[300px]">
          <div className="px-4 py-2 bg-slate-50 border-b border-gray-100 shrink-0 h-[53px] flex items-center">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Timeline</span>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <div className="relative pl-6 pb-10 space-y-0">
              <div className="absolute left-[15px] top-2 bottom-0 w-0.5 bg-gray-200" />
              {timeline.map((item) => {
                if (item.isGap) {
                  return (
                    <div key={item.id} className="relative flex items-start group mb-3 opacity-60 hover:opacity-100 transition-opacity">
                      <div className="absolute left-[-17px] mt-1 w-2.5 h-2.5 rounded-full bg-gray-300 border-2 border-slate-50" />
                      <div className="flex-1 ml-3 py-1.5 px-3 border border-dashed border-gray-300 rounded-lg text-xs text-gray-400 flex justify-between items-center bg-gray-50/50">
                         <span className="font-mono">{minutesToTimeStr(item.start)} - {minutesToTimeStr(item.end)}</span>
                         <span>Empty ({formatDuration(item.duration)})</span>
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={item.id} className="relative flex items-start mb-4 group">
                    <div className={`absolute left-[-50px] top-0 w-10 text-right text-[10px] font-mono font-medium ${item.type === 'fixed' ? 'text-indigo-600' : 'text-slate-400'}`}>
                      {minutesToTimeStr(item.start)}
                    </div>
                    <div className={`absolute left-[-19px] mt-1.5 w-3 h-3 rounded-full border-2 z-10 ${item.isCompleted ? 'bg-emerald-500 border-emerald-500' : item.type === 'fixed' ? 'bg-indigo-600 border-indigo-600' : 'bg-white border-indigo-400'}`} />
                    <div className={`flex-1 ml-2 p-2.5 rounded-xl border shadow-sm transition-all duration-200 ${item.isCompleted ? 'bg-emerald-50/50 border-emerald-100' : item.type === 'fixed' ? 'bg-indigo-50/50 border-indigo-100' : 'bg-white border-gray-200 hover:border-indigo-300 hover:shadow-md'}`}>
                      <div className="flex justify-between items-start mb-1">
                        <div className="flex items-center gap-2 overflow-hidden">
                           {item.isCompleted ? <CheckCircle2 size={14} className="text-emerald-500 shrink-0" /> : <Circle size={14} className="text-slate-300 shrink-0" />}
                           <span className={`text-sm font-medium truncate ${item.isCompleted ? 'text-slate-500 line-through' : 'text-slate-800'}`}>{item.content}</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1">
                         <span className="bg-slate-100 px-1.5 py-0.5 rounded-full">{formatDuration(item.duration)}</span>
                         <div className="flex gap-1">
                            {item.blockId && <span className="text-slate-300 font-mono">ID:{item.blockId}</span>}
                            {item.type === 'fixed' && <span className="text-indigo-600 font-medium">Fixed</span>}
                         </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}