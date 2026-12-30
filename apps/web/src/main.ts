import { channel, localFetch } from './base';
import { initializeWindow, startWindowSave } from './windows';
import { menu } from './components/menu';
import { Layout } from './components/layout';
import { workspaceMenu, versionMenu } from './components/workspaces';
import type { FileContent, SessionInfo, SessionCreate } from '@remotepad2/protocol';
import { api, button, setWorkspaceReady } from './api';
import { workspaceKey, sshTarget } from './connection';
import { RemoteConnection } from './remote-connection';
import { connectionsButton } from './components/connections';
import { CodexPanel } from './components/codex';
import { TerminalPanel } from './components/terminal';
import { FolderPanel } from './components/folder';
import { isImage } from './components/render';
import { EditorPanel } from './components/editor';
import { FilesIndex } from './components/files';
import { SessionsIndex, type SessionAttention } from './components/sessions';
import { localChannel, workspaceChannel } from './channel';
import '@xterm/xterm/css/xterm.css';
import './style.css';

await initializeWindow();
document.querySelector('#app')!.innerHTML = `
<header><div class="header-left"><div id="version"></div><div id="channel"></div></div><nav id="controls"></nav><div class="header-right"><div id="layout-menu"></div><div id="host"></div></div></header>
<div id="disconnect-banner" role="alert" hidden><span id="disconnect-text"></span><button type="button" id="disconnect-reconnect">Reconnect</button></div>
<main id="workbench"><aside id="files-index"></aside><div id="workspace"><section id="editor" class="panel">
<div id="editor-panes"><div id="primary-editor" class="editor-pane"><div class="tabs" id="editor-tabs"></div><div id="editor-content" class="panel-content"></div></div><div id="editor-divider" role="separator" aria-label="Editor split width" hidden></div><div id="secondary-editor" class="editor-pane" hidden><div class="tabs" id="secondary-tabs"></div><div id="secondary-content" class="panel-content"></div></div></div></section>
<section id="terminal" class="panel"><div class="tabs" id="terminal-tabs"></div><div id="terminal-content" class="panel-content"></div></section></div><aside id="sessions-index"></aside></main>
<footer id="status" role="status">Ready</footer>`;
const get = (id: string) => document.getElementById(id)!;
const status = (message: string) => { get('status').textContent = message; };
const terminals = new Map<string, { info: SessionInfo; panel: TerminalPanel | CodexPanel; remoteUrl?:string }>();
const editors = new Map<string, EditorPanel | FolderPanel>();
let activeSession = '';
let activeFile = '';
let secondaryFile = '';
let focusedPane: 'left' | 'right' = 'left';
let splitOpen = localStorage.getItem(workspaceKey('editor-split')) === 'true';
let splitRatio = Number(localStorage.getItem(workspaceKey('editor-ratio'))) || 0.5;
const secondary = new Map<string, EditorPanel | FolderPanel>();
get('primary-editor').onpointerdown = () => { if (focusedPane !== 'left') { focusedPane = 'left'; renderEditors(); } };
get('secondary-editor').onpointerdown = () => { if (focusedPane !== 'right') { focusedPane = 'right'; renderEditors(); } };
window.addEventListener('blur', () => {
  const active = document.activeElement;
  if (!(active instanceof HTMLIFrameElement)) return;
  const side: PaneSide | null = get('secondary-editor').contains(active) ? 'right' : get('primary-editor').contains(active) ? 'left' : null;
  if (side && focusedPane !== side) { focusedPane = side; renderEditors(); }
});
let sessionList: SessionInfo[] = [];
const attention = new Map<string, SessionAttention>();
const baseTitle = sshTarget ? `${sshTarget} · RemotePad2` : 'RemotePad2';
let disconnectedState = false;
function updateTitle() {
  let bells = 0, unreads = 0;
  for (const state of attention.values()) { if (state.bell) bells++; else if (state.unread) unreads++; }
  const prefix = disconnectedState ? '[Disconnected] ' : '';
  document.title = prefix + (bells ? `● (${bells}) ${baseTitle}` : unreads ? `• (${unreads}) ${baseTitle}` : baseTitle);
}
function setDisconnected(disconnected: boolean, detail?: string) {
  disconnectedState = disconnected;
  const appEl = document.getElementById('app');
  const banner = get('disconnect-banner');
  const text = get('disconnect-text');
  const btn = get('disconnect-reconnect') as HTMLButtonElement;
  appEl?.classList.toggle('disconnected', disconnected);
  banner.hidden = !disconnected;
  if (disconnected) {
    text.textContent = detail || (sshTarget ? `Disconnected from ${sshTarget} · remote shells are kept running` : 'Backend unavailable · reconnecting…');
    btn.disabled = Boolean(recovering);
    btn.textContent = recovering ? 'Reconnecting…' : 'Reconnect';
  }
  updateTitle();
}
get('disconnect-reconnect').onclick = () => { void recoverWorkspace(); };
document.title = baseTitle;
const panels = new Layout(get);
const visibility = panels.visible;
const layout = () => panels.apply();
panels.menu(get('layout-menu'));
workspaceMenu(get('version'),()=>void recoverWorkspace());
versionMenu(get('channel'));
const showMachine = connectionsButton(get('host'), status, (info,url) => {
  if(url){const terminal=terminals.get(info.id);if(terminal){terminal.remoteUrl=url;renderTerminals();}}
  else openSession(info);
},()=>recoverWorkspace());
function renderTerminals() {
  const tabs = [...terminals].map(([id, { info, panel }]) => {
    panel.element.hidden = id !== activeSession;
    const tab = document.createElement('div');
    tab.className = 'tab' + (id === activeSession ? ' active' : '');
    const closeLabel = 'Close tab and end session';
    const close = button('×', () => void closeSession(id), closeLabel);
    close.setAttribute('aria-label', closeLabel);
    tab.append(button(info.name + (info.kind === 'ssh-connect' ? '' : ' ' + id.slice(0, 6)), () => openSession(info)));
    const remoteUrl=terminals.get(id)?.remoteUrl;
    if(remoteUrl){const link=document.createElement('a');link.href=remoteUrl;link.target='_blank';link.rel='noopener';link.textContent='↗';link.title='Open remote workspace';link.setAttribute('aria-label','Open remote workspace');tab.append(link);}
    tab.append(close);
    tab.oncontextmenu=event=>menu(event,[{label:'Open',action:()=>openSession(info)},...(info.kind!=='codex-app'?[{label:'Rename',action:()=>{void renameSession(info).catch(reason=>status(reason.message));}}]:[]),{label:info.kind==='codex-app'?'Detach':'Close session',action:()=>void closeSession(id)}]);
    return tab;
  });
  get('terminal-tabs').replaceChildren(...tabs, button('+', () => void createSession(), 'New shell'));
  sessions.render([...sessionList, ...[...terminals.values()].filter((t) => t.info.kind === 'codex-app').map((t) => t.info)], activeSession, attention);
}
function openSession(info: SessionInfo, activate = true) {
  if(activate){ activeSession = info.id; attention.delete(info.id); updateTitle(); }
  if (!terminals.has(info.id)) {
    const report = (message: string) => { if (activeSession === info.id) status(message); };
    const panel = info.kind === 'codex-app' ? new CodexPanel(info.codexId!, report) : new TerminalPanel(info.id, report, info.kind==='ssh-connect');
    terminals.set(info.id, { info, panel });
    get('terminal-content').append(panel.element);
  }
  if(activate){
    visibility.terminal = true;
    if (info.kind !== 'ssh-connect' || !sshTarget) localStorage.setItem(workspaceKey(channel ? 'session.' + channel : 'session'), info.id);
  }
  renderTerminals();
  layout();
}
async function closeSession(id: string) {
  try {
    const kind=terminals.get(id)?.info.kind;
    if(kind==='ssh-connect')await localFetch('/api/sessions/'+id,{method:'DELETE'});
    else if(kind!=='codex-app')await api('/api/sessions/'+id,{method:'DELETE'});
    const terminal = terminals.get(id);
    terminal?.panel.dispose();
    terminal?.panel.element.remove();
    terminals.delete(id);
    attention.delete(id);
    sessionList = sessionList.filter((s) => s.id !== id);
    if (id === activeSession) activeSession = [...terminals.keys()].at(-1) || '';
    const selected = terminals.get(activeSession)?.info;
    if (selected?.kind !== 'ssh-connect' || !sshTarget) localStorage.setItem(workspaceKey(channel ? 'session.' + channel : 'session'), activeSession);
    updateTitle();
    renderTerminals();
  } catch (error) { status((error as Error).message); }
}
async function launchSession(options:SessionCreate={}) {
  const info=await api<SessionInfo>('/api/sessions',{method:'POST',body:JSON.stringify(options)});
  if(options.agent && options.agent!=='shell' && info.agent!==options.agent){
    await api('/api/sessions/'+encodeURIComponent(info.id),{method:'DELETE'});
    throw new Error('Update and restart the selected backend to launch agent sessions.');
  }
  await refresh();openSession(info);
}
async function createSession() {
  try {await launchSession({cwd:localStorage.getItem(workspaceKey('directory'))||undefined});}
  catch(error){status((error as Error).message);}
}
async function renameSession(info:SessionInfo){
  const name=prompt('Session name',info.name);if(name===null)return;
  const route='/api/sessions/'+encodeURIComponent(info.id);
  const updated=info.kind==='ssh-connect'?await localFetch(route,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})}).then(async r=>{const value=await r.json();if(!r.ok)throw new Error(value.error);return value as SessionInfo;}):await api<SessionInfo>(route,{method:'PATCH',body:JSON.stringify({name})});
  const terminal=terminals.get(info.id);if(terminal)terminal.info=updated;
  sessionList=sessionList.map(row=>row.id===info.id?updated:row);renderTerminals();
}
type PaneSide = 'left' | 'right';
const paneMap = (side: PaneSide) => side === 'left' ? editors : secondary;
const paneContent = (side: PaneSide) => get(side === 'left' ? 'editor-content' : 'secondary-content');
const serializeTabs = (map: Map<string, EditorPanel | FolderPanel>) =>
  JSON.stringify([...map].map(([path, panel]) => panel instanceof FolderPanel ? { folder: panel.path } : { file: path }));

function syncEditor(path: string, from: EditorPanel) {
  const state = from.snapshot();
  const original = editors.get(path), other = secondary.get(path);
  if (original instanceof EditorPanel && original !== from) original.sync(state);
  if (other instanceof EditorPanel && other !== from) other.sync(state);
  renderEditors();
}
function cloneIntoPane(path: string, side: PaneSide) {
  const target = paneMap(side), other = paneMap(side === 'left' ? 'right' : 'left');
  if (target.has(path)) return true;
  const source = other.get(path);
  if (!source) return false;
  let panel: EditorPanel | FolderPanel;
  if (source instanceof FolderPanel) {
    panel = new FolderPanel(source.path, (filePath) => void openFile(filePath), renderEditors, status);
  } else {
    panel = new EditorPanel(source.snapshot().file, () => syncEditor(path, panel as EditorPanel), status);
    panel.sync(source.snapshot());
  }
  target.set(path, panel);
  paneContent(side).append(panel.element);
  return true;
}
function collapseEmptyPane() {
  if (!splitOpen) return;
  if (secondary.size === 0) {
    splitOpen = false;
    secondaryFile = '';
    focusedPane = 'left';
    return;
  }
  if (editors.size === 0) {
    for (const [key, panel] of secondary) {
      editors.set(key, panel);
      get('editor-content').append(panel.element);
    }
    secondary.clear();
    activeFile = secondaryFile || [...editors.keys()].at(-1) || '';
    secondaryFile = '';
    splitOpen = false;
    focusedPane = 'left';
  }
}
function closeTab(side: PaneSide, path: string, skipRender = false): boolean {
  const target = paneMap(side), other = paneMap(side === 'left' ? 'right' : 'left');
  const panel = target.get(path);
  if (!panel) return true;
  if (panel.dirty && !other.has(path) && !confirm('Discard unsaved changes in ' + path + '?')) return false;
  panel.element.remove();
  target.delete(path);
  if (side === 'left' && activeFile === path) activeFile = [...target.keys()].at(-1) || '';
  if (side === 'right' && secondaryFile === path) secondaryFile = [...target.keys()].at(-1) || '';
  if (!skipRender) {
    collapseEmptyPane();
    renderEditors();
  }
  return true;
}
function closeMultiple(side: PaneSide, paths: string[]) {
  for (const path of paths) {
    if (!closeTab(side, path, true)) break;
  }
  collapseEmptyPane();
  renderEditors();
}
function mergeRightIntoLeft() {
  for (const [key, panel] of secondary) {
    if (editors.has(key)) {
      panel.element.remove();
    } else {
      editors.set(key, panel);
      get('editor-content').append(panel.element);
    }
  }
  secondary.clear();
  if (!activeFile || !editors.has(activeFile)) activeFile = [...editors.keys()].at(-1) || '';
  secondaryFile = '';
  splitOpen = false;
  focusedPane = 'left';
}
function renderEditors() {
  localStorage.setItem(workspaceKey('editor-tabs'), serializeTabs(editors));
  localStorage.setItem(workspaceKey('secondary-tabs'), serializeTabs(secondary));
  const active = editors.get(activeFile);
  localStorage.setItem(workspaceKey('active-file'), active instanceof FolderPanel ? 'folder:' + active.path : activeFile);
  const secActive = secondary.get(secondaryFile);
  localStorage.setItem(workspaceKey('secondary-file'), secActive instanceof FolderPanel ? 'folder:' + secActive.path : secondaryFile);
  localStorage.setItem(workspaceKey('editor-split'), String(splitOpen));
  get('secondary-editor').hidden = get('editor-divider').hidden = !splitOpen;
  get('primary-editor').classList.toggle('focused', splitOpen && focusedPane === 'left');
  get('secondary-editor').classList.toggle('focused', splitOpen && focusedPane === 'right');
  get('primary-editor').style.flex = splitOpen ? String(splitRatio) : '1';
  get('secondary-editor').style.flex = String(1 - splitRatio);
  const panes: readonly [PaneSide, string, string][] = [
    ['left', 'editor-tabs', activeFile],
    ['right', 'secondary-tabs', secondaryFile],
  ];
  for (const [side, container, current] of panes) {
    const map = paneMap(side);
    const keys = [...map.keys()];
    get(container).replaceChildren(...keys.map((path, index) => {
      const editor = map.get(path)!;
      editor.element.hidden = path !== current;
      const tab = document.createElement('div');
      tab.className = 'tab' + (editor instanceof FolderPanel ? ' folder-tab' : '') + (path === current ? ' active' : '');
      const otherSide: PaneSide = side === 'left' ? 'right' : 'left';
      const rightKeys = keys.slice(index + 1);
      const otherKeys = keys.filter((k) => k !== path);
      tab.oncontextmenu = (event) => menu(event, [
        ...(editor instanceof FolderPanel ? [{ label: 'Refresh folder', action: () => editor.refresh() }] : [
          { label: 'Save', hint: 'Ctrl/⌘+S', action: () => void editor.save() },
        ]),
        { label: 'Open in other pane', action: () => {
          splitOpen = true;
          cloneIntoPane(path, otherSide);
          if (otherSide === 'right') secondaryFile = path; else activeFile = path;
          focusedPane = otherSide;
          renderEditors();
        } },
        ...(keys.length > 1 || splitOpen ? [{ label: 'Move to other pane', action: () => {
          splitOpen = true;
          cloneIntoPane(path, otherSide);
          if (otherSide === 'right') secondaryFile = path; else activeFile = path;
          focusedPane = otherSide;
          closeTab(side, path, true);
          collapseEmptyPane();
          renderEditors();
        } }] : []),
        { label: 'Close', action: () => closeTab(side, path) },
        ...(otherKeys.length ? [{ label: 'Close Others', action: () => closeMultiple(side, otherKeys) }] : []),
        ...(rightKeys.length ? [{ label: 'Close to the Right', action: () => closeMultiple(side, rightKeys) }] : []),
      ]);
      tab.append(button((editor.dirty ? '● ' : '') + (editor instanceof FolderPanel ? editor.label : path.split('/').pop()), () => {
        focusedPane = side; if (side === 'left') activeFile = path; else secondaryFile = path; renderEditors();
      }, path), button('×', () => closeTab(side, path), 'Close file'));
      return tab;
    }));
    const split = button('◫', () => {
      if (!splitOpen) {
        splitOpen = true;
        if (activeFile && cloneIntoPane(activeFile, 'right')) secondaryFile = activeFile;
        focusedPane = 'right';
      } else {
        mergeRightIntoLeft();
      }
      renderEditors();
    }, splitOpen ? 'Close the second editor' : 'Split the editor in two');
    split.className = 'editor-split-toggle'; split.setAttribute('aria-label', splitOpen ? 'Close the second editor' : 'Split the editor in two');
    get(container).append(split);
  }
}
const editorDivider = get('editor-divider');
editorDivider.onpointerdown = (event) => {
  event.preventDefault(); editorDivider.setPointerCapture(event.pointerId);
  const shield = document.createElement('div'); shield.className = 'resize-shield vertical'; document.body.append(shield);
  editorDivider.onpointermove = (move) => { const bounds = get('editor-panes').getBoundingClientRect(); splitRatio = Math.max(0.2, Math.min(0.8, (move.clientX - bounds.left) / bounds.width)); get('primary-editor').style.flex = String(splitRatio); get('secondary-editor').style.flex = String(1 - splitRatio); };
  const end = () => { shield.remove(); editorDivider.onpointermove = null; localStorage.setItem(workspaceKey('editor-ratio'), String(splitRatio)); };
  editorDivider.onpointerup = end; editorDivider.onpointercancel = end;
};
async function openFile(path: string, side: PaneSide = splitOpen && focusedPane === 'right' ? 'right' : 'left') {
  try {
    const target = paneMap(side);
    if (!target.has(path) && !cloneIntoPane(path, side)) {
      const data = isImage(path) ? { path, content: '', revision: '' } : await api<FileContent>('/api/file?path=' + encodeURIComponent(path));
      const panel: EditorPanel = new EditorPanel(data, () => syncEditor(path, panel), status);
      target.set(path, panel);
      paneContent(side).append(panel.element);
    }
    if (side === 'right') secondaryFile = path; else activeFile = path;
    focusedPane = side;
    visibility.editor = true;
    renderEditors();
    layout();
  } catch (error) { status((error as Error).message); }
}
function openFolder(directory: string, side: PaneSide = splitOpen && focusedPane === 'right' ? 'right' : 'left') {
  const key = 'folder:' + directory;
  const target = paneMap(side);
  if (!target.has(key)) {
    const panel = new FolderPanel(directory, (path) => void openFile(path), renderEditors, status);
    target.set(key, panel);
    paneContent(side).append(panel.element);
  }
  if (side === 'right') secondaryFile = key; else activeFile = key;
  focusedPane = side;
  visibility.editor = true;
  renderEditors();
  layout();
}
let recovering:Promise<void>|undefined, initialized=false;
const remote=new RemoteConnection(sshTarget,status,openSession);
setWorkspaceReady(remote.ensure());
const files = new FilesIndex((path) => void openFile(path), (path) => localStorage.setItem(workspaceKey('directory'), path), openFolder,()=>void recoverWorkspace());
const sessions = new SessionsIndex({open:openSession,createShell:()=>void createSession(),launch:launchSession,rename:renameSession,close:info=>closeSession(info.id),directory:()=>localStorage.getItem(workspaceKey('directory'))||'',resume:async (codexId) => {
  const info = await api<SessionInfo>('/api/sessions', { method: 'POST', body: JSON.stringify({ codexId }) });
  await refresh();
  openSession(info);
}, metadata:(metadata) => {
  for (const terminal of terminals.values()) {
    const info = metadata.find((session) => session.id === terminal.info.codexId);
    if (info && !terminal.info.renamed) terminal.info.name = info.title;
  }
  renderTerminals();
}});
get('files-index').append(files.element);
get('sessions-index').append(sessions.element);
function applySessions(next: SessionInfo[]) {
  sessionList = next;
  for (const [id, terminal] of terminals) {
    if (terminal.info.kind === 'codex-app' || (terminal.info.kind === 'ssh-connect' && sshTarget)) continue;
    const info = sessionList.find((s) => s.id === id);
    if (info) terminal.info = info;
    else {
      terminal.panel.dispose();
      terminal.panel.element.remove();
      terminals.delete(id);
      attention.delete(id);
      if (activeSession === id) activeSession = [...terminals.keys()].at(-1) || '';
    }
  }
  updateTitle();
  renderTerminals();
}
async function refresh() {
  const result = await api<{ sessions: SessionInfo[] }>('/api/sessions');
  applySessions(result.sessions);
}
async function start(savedVisibility={...visibility}) {
  try {
    const savedTabs = JSON.parse(localStorage.getItem(workspaceKey('editor-tabs')) || '[]');
    const savedSecondaryTabs = JSON.parse(localStorage.getItem(workspaceKey('secondary-tabs')) || '[]');
    const savedSecondary = localStorage.getItem(workspaceKey('secondary-file'));
    const savedActive = localStorage.getItem(workspaceKey('active-file'));
    for (const tab of Array.isArray(savedTabs) ? savedTabs : []) {
      if (typeof tab.folder === 'string') openFolder(tab.folder, 'left');
      else if (typeof tab.file === 'string') await openFile(tab.file, 'left');
    }
    if (splitOpen) {
      const rightList = Array.isArray(savedSecondaryTabs) && savedSecondaryTabs.length
        ? savedSecondaryTabs
        : savedSecondary ? [savedSecondary.startsWith('folder:') ? { folder: savedSecondary.slice(7) } : { file: savedSecondary }] : [];
      for (const tab of rightList) {
        if (typeof tab.folder === 'string') openFolder(tab.folder, 'right');
        else if (typeof tab.file === 'string') await openFile(tab.file, 'right');
      }
    }
    if (savedActive && editors.has(savedActive)) activeFile = savedActive;
    if (savedSecondary && secondary.has(savedSecondary)) secondaryFile = savedSecondary;
    if (splitOpen && secondary.size === 0) splitOpen = false;
    focusedPane = 'left';
    renderEditors();
    const health = await api<{ hostname: string }>('/api/health');
    showMachine(health.hostname);
    await refresh();
    if (!sshTarget && terminals.get(activeSession)?.info.kind === 'ssh-connect') { layout(); return; }
    const savedId = localStorage.getItem(workspaceKey(channel ? 'session.' + channel : 'session'));
    if (savedId?.startsWith('app:')) {
      const info = await api<SessionInfo>('/api/sessions', { method: 'POST', body: JSON.stringify({ codexId: savedId.slice(4) }) });
      openSession(info);
      Object.assign(visibility, savedVisibility); layout();
      return;
    }
    const previous = sessionList.find((s) => s.id === savedId);
    if (previous) openSession(previous);
    else await createSession();
    Object.assign(visibility, savedVisibility); layout();
  } catch (error) { throw error; }
}
async function recoverWorkspace(){
  if(recovering)return recovering;
  const savedVisibility={...visibility};
  const connection=remote.ensure();setWorkspaceReady(connection);
  recovering=(async()=>{
    if (disconnectedState) {
      const btn = get('disconnect-reconnect') as HTMLButtonElement;
      btn.disabled = true; btn.textContent = 'Reconnecting…';
    }
    await connection;
    if(!initialized){await start(savedVisibility);initialized=true;}else{
      const health=await api<{hostname:string}>('/api/health');showMachine(health.hostname);await refresh();
      const savedId=localStorage.getItem(workspaceKey(channel?'session.'+channel:'session'));
      const selected=sessionList.find(s=>s.id===savedId)||terminals.get(savedId||'')?.info;if(selected)openSession(selected);
      for(const panel of [...editors.values(),...secondary.values()])if(panel instanceof FolderPanel)panel.refresh();
      Object.assign(visibility,savedVisibility);layout();
    }
    await Promise.all([files.refresh(),sessions.refresh()]);
    workspaceChannel.start();
    setDisconnected(false);
    status(sshTarget?'Connected to '+sshTarget:'Workspace refreshed');
  })().catch(error=>{
    const msg=(error as Error).message;
    status(msg);
    if (sshTarget) setDisconnected(true, `${sshTarget} disconnected · ${msg}`);
  }).finally(()=>{
    recovering=undefined;
    if (disconnectedState) {
      const btn = get('disconnect-reconnect') as HTMLButtonElement;
      btn.disabled = false; btn.textContent = 'Reconnect';
    }
  });
  return recovering;
}
workspaceChannel.on((event) => {
  if (event.type === 'sessions.snapshot') {
    applySessions(event.sessions);
  } else if (event.type === 'sessions.upsert') {
    const index = sessionList.findIndex((s) => s.id === event.session.id);
    if (index >= 0) sessionList[index] = event.session; else sessionList.push(event.session);
    const terminal = terminals.get(event.session.id);
    if (terminal) terminal.info = event.session;
    renderTerminals();
  } else if (event.type === 'sessions.removed') {
    sessionList = sessionList.filter((s) => s.id !== event.id);
    const terminal = terminals.get(event.id);
    if (terminal && terminal.info.kind !== 'codex-app' && !(terminal.info.kind === 'ssh-connect' && sshTarget)) {
      terminal.panel.dispose();
      terminal.panel.element.remove();
      terminals.delete(event.id);
      if (activeSession === event.id) activeSession = [...terminals.keys()].at(-1) || '';
    }
    attention.delete(event.id);
    updateTitle();
    renderTerminals();
  } else if (event.type === 'session.activity') {
    const row = sessionList.find((s) => s.id === event.id);
    if (row) { row.lastOutputAt = event.lastOutputAt; if (event.bell) row.bellAt = event.lastOutputAt; }
    const terminal = terminals.get(event.id);
    if (terminal) { terminal.info.lastOutputAt = event.lastOutputAt; if (event.bell) terminal.info.bellAt = event.lastOutputAt; }
    if (event.id !== activeSession || document.hidden) {
      const prev = attention.get(event.id);
      attention.set(event.id, { unread: true, bell: Boolean(prev?.bell || event.bell) });
      updateTitle();
      renderTerminals();
    }
  } else if (event.type === 'history.updated') {
    sessions.setHistory(event.sessions);
  } else if (event.type === 'fs.changed') {
    files.onFsChanged(event.directory);
    window.dispatchEvent(new CustomEvent('fs-changed', { detail: event.directory }));
  }
});
let wasDisconnected = false;
let lastResumeAt = 0;
let resuming = false;
async function trySilentResume() {
  if (!sshTarget || !initialized || recovering || resuming || workspaceChannel.isConnected) return;
  const now = Date.now();
  if (now - lastResumeAt < 5000) return;
  lastResumeAt = now;
  resuming = true;
  try {
    const res = await localFetch('/api/ssh/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: sshTarget }),
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const data = await res.json() as { connected?: boolean };
      if (data.connected) workspaceChannel.reconnectNow();
    }
  } catch { /* Non-fatal: user can still Refresh workspace manually. */ }
  finally { resuming = false; }
}
workspaceChannel.onState((connected) => {
  if (connected) {
    if (wasDisconnected || disconnectedState) {
      wasDisconnected = false;
      setDisconnected(false);
      status(sshTarget ? 'Connected to ' + sshTarget : 'Connected');
    }
  } else if (initialized && !recovering) {
    wasDisconnected = true;
    setDisconnected(true);
    status(sshTarget ? 'SSH disconnected · Refresh workspace to reconnect' : 'Backend unavailable · reconnecting…');
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    if (activeSession && attention.delete(activeSession)) {
      updateTitle();
      renderTerminals();
    }
    void trySilentResume();
  }
});
window.addEventListener('online', () => { void trySilentResume(); });
window.addEventListener('beforeunload', (event) => {
  if ([...editors.values(), ...secondary.values()].some((editor) => editor.dirty)) { event.preventDefault(); event.returnValue = ''; }
});
localChannel.start();
layout();
void recoverWorkspace().finally(startWindowSave);
