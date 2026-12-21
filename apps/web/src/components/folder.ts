import { iconControl } from './icons';
import { copyText } from './highlight';
import { downloadFile } from './render';
import type { FileEntry } from '@remotepad2/protocol';
import { workspaceKey } from '../connection';
import { api, button } from '../api';
import { menu } from './menu';

export class FolderPanel {
  readonly element = document.createElement('section');
  readonly dirty = false;
  label = '';
  private current: string;
  private currentGit = false;
  private listing = document.createElement('div');
  private address = document.createElement('input');
  private details = true;
  private selected = new Set<string>();
  private anchor = -1;
  private entries: FileEntry[] = [];
  private generation = 0;
  private downloadBtn?: HTMLButtonElement;
  get path() { return this.current; }
  refresh() { void this.load(this.current); }
  constructor(directory: string, private open: (path: string) => void, private changed: () => void,
    private status: (text: string) => void) {
    this.current = directory;
    this.label = (directory.split('/').pop() || '/') + '/';
    this.element.className = 'folder-body';
    this.element.setAttribute('aria-label', 'Folder explorer');
    const toolbar = document.createElement('form'); toolbar.className = 'folder-toolbar';
    this.address.setAttribute('aria-label', 'Explorer directory');
    toolbar.onsubmit = (event) => { event.preventDefault(); void this.load(this.address.value); };
    const icons = button('▦', () => { this.details = false; this.updateMode(); }, 'Icons'); icons.setAttribute('aria-label', 'Icons');
    const details = button('☷', () => { this.details = true; this.updateMode(); }, 'Details'); details.setAttribute('aria-label', 'Details');
    const up = button('↑', () => void this.load(this.current.split('/').slice(0, -1).join('/') || '/'), 'Parent directory');
    const newFile = iconControl(button('', () => void this.createEntry('file')), 'New file', 'new-file');
    const newFolder = iconControl(button('', () => void this.createEntry('directory')), 'New folder', 'new-folder');
    const downloadBtn = iconControl(button('', () => void this.downloadSelected()), 'Download selected files', 'download');
    downloadBtn.disabled = true;
    this.downloadBtn = downloadBtn;
    const refresh = iconControl(button('', () => this.refresh()), 'Refresh folder', 'refresh');
    toolbar.append(up, this.address, newFile, newFolder, downloadBtn, icons, details, refresh);
    for (const control of [up, newFile, newFolder, downloadBtn, icons, details, refresh]) control.type = 'button';
    this.listing.className = 'folder-items';
    this.listing.onclick = (event) => { if (event.target === this.listing) { this.selected.clear(); this.updateSelection(); } };
    this.listing.oncontextmenu = (event) => {
      if (event.target === this.listing) menu(event, [
        { label: 'New file…', action: () => void this.createEntry('file') },
        { label: 'New folder…', action: () => void this.createEntry('directory') },
        { label: 'Copy full path', action: () => void copyText(this.current) },
        { label: 'Refresh', action: () => this.refresh() },
        { label: 'Add folder to Favorites', action: () => void this.pin('favorites', this.current) },
        ...(this.currentGit ? [{ label: 'Add folder to Repos', action: () => void this.pin('repos', this.current) }] : []),
      ]);
    };
    this.element.append(toolbar, this.listing);
    window.addEventListener('hidden-files-changed', () => { if (this.element.isConnected) this.refresh(); });
    window.addEventListener('fs-changed', (event) => {
      if (this.element.isConnected && (event as CustomEvent<string>).detail === this.current) this.refresh();
    });
    void this.load(directory);
  }
  private async createEntry(kind: 'file' | 'directory', directory = this.current) {
    const raw = prompt(kind === 'directory' ? 'New folder name' : 'New file name');
    const name = raw?.trim();
    if (!name) return;
    try {
      const created = await api<FileEntry>('/api/files', { method: 'POST', body: JSON.stringify({ directory, name, kind }) });
      window.dispatchEvent(new CustomEvent('fs-changed', { detail: directory }));
      if (directory === this.current) await this.load(this.current);
      if (!created.directory) this.open(created.path);
    } catch (error) { this.status((error as Error).message); }
  }
  private async pin(kind: 'favorites' | 'repos', path: string) {
    try {
      await api('/api/navigation', { method: 'POST', body: JSON.stringify({ kind, path }) });
      window.dispatchEvent(new Event('navigation-changed'));
    } catch (error) { this.status((error as Error).message); }
  }
  private updateMode() {
    this.listing.classList.toggle('details', this.details);
    this.element.querySelector('[aria-label="Icons"]')?.setAttribute('aria-pressed', String(!this.details));
    this.element.querySelector('[aria-label="Details"]')?.setAttribute('aria-pressed', String(this.details));
  }
  private selectedFiles() {
    return this.entries.filter((entry) => !entry.directory && this.selected.has(entry.path));
  }
  private async downloadSelected() {
    for (const file of this.selectedFiles()) {
      try { await downloadFile(file.path); }
      catch (error) { this.status((error as Error).message); break; }
    }
  }
  private updateSelection() {
    for (const row of Array.from(this.listing.querySelectorAll<HTMLElement>('.folder-item'))) {
      const selected = this.selected.has(row.dataset.path || ''); row.classList.toggle('selected', selected); row.setAttribute('aria-selected', String(selected));
    }
    if (this.downloadBtn) this.downloadBtn.disabled = this.selectedFiles().length === 0;
  }
  private async load(directory: string) {
    const generation = ++this.generation;
    try {
      const result = await api<{ path: string; git?: boolean; entries: FileEntry[] }>('/api/files?details=1&path=' + encodeURIComponent(directory));
      if (generation !== this.generation) return;
      this.current = result.path;
      this.currentGit = Boolean(result.git);
      this.address.value = result.path;
      this.label = (result.path.split('/').pop() || '/') + '/';
      this.entries = result.entries.filter((entry) => localStorage.getItem(workspaceKey('show-hidden')) === 'true' || !entry.name.startsWith('.')); this.selected.clear(); this.anchor = -1;
      this.changed();
      this.listing.replaceChildren();
      const heading = document.createElement('div'); heading.className = 'folder-detail-heading';
      for (const name of ['Name', 'Size', 'Modified']) { const span = document.createElement('span'); span.textContent = name; heading.append(span); }
      this.listing.append(heading);
      for (const [index, entry] of this.entries.entries()) {
        const row = button('', () => {}, entry.path);
        row.className = 'folder-item'; row.dataset.path = entry.path;
        row.onclick = (event) => {
          if (event.shiftKey && this.anchor >= 0) {
            if (!event.ctrlKey && !event.metaKey) this.selected.clear();
            for (let n = Math.min(this.anchor, index); n <= Math.max(this.anchor, index); n++) this.selected.add(this.entries[n].path);
          } else if (event.ctrlKey || event.metaKey) {
            if (this.selected.has(entry.path)) this.selected.delete(entry.path); else this.selected.add(entry.path);
            this.anchor = index;
          } else { this.selected = new Set([entry.path]); this.anchor = index; }
          this.updateSelection();
        };
        const icon = document.createElement('span'); icon.className = 'folder-icon'; icon.textContent = entry.directory ? '▣' : '▤';
        const name = document.createElement('span'); name.className = 'folder-name'; name.textContent = entry.name;
        const size = document.createElement('span'); size.className = 'folder-size'; size.textContent = entry.directory || entry.size == null ? '—' : entry.size < 1024 ? entry.size + ' B' : (entry.size / 1024).toFixed(1) + ' KB';
        const modified = document.createElement('span'); modified.className = 'folder-modified'; modified.textContent = entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString() : '—';
        row.append(icon, name, size, modified);
        const open = () => entry.directory ? void this.load(entry.path) : this.open(entry.path);
        row.ondblclick = open;
        row.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); open(); } };
        row.oncontextmenu = (event) => {
          if (!this.selected.has(entry.path)) { this.selected = new Set([entry.path]); this.updateSelection(); }
          const filesToDownload = this.selectedFiles();
          menu(event, [
            { label: 'Open', hint: 'Dbl-click / Enter', action: open },
            ...(filesToDownload.length ? [{ label: filesToDownload.length > 1 ? `Download (${filesToDownload.length})` : 'Download', action: () => void this.downloadSelected() }] : []),
            { label: 'Copy full path', action: () => void copyText(entry.path) },
            ...(entry.directory ? [
              { label: 'New file…', action: () => void this.createEntry('file', entry.path) },
              { label: 'New folder…', action: () => void this.createEntry('directory', entry.path) },
              { label: 'Add to Favorites', action: () => void this.pin('favorites', entry.path) },
              ...(entry.git ? [{ label: 'Add to Repos', action: () => void this.pin('repos', entry.path) }] : []),
            ] : []),
            { label: 'Refresh', action: () => this.refresh() },
          ]);
        };
        this.listing.append(row);
      }
      this.updateSelection();
      this.updateMode();
    } catch (error) { this.status((error as Error).message); }
  }
}
