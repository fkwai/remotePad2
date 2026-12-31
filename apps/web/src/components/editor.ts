import type { FileContent } from '@remotepad2/protocol';
import { api, button } from '../api';
import { copyText, isCodeFile, renderCode } from './highlight';
import { iconControl } from './icons';
import { renderMarkdownDocument } from './markdown';
import { menu } from './menu';
import { downloadFile, isImage, jsonTree, previewUrl, table } from './render';

export class EditorPanel {
  readonly element = document.createElement('section');
  private text = document.createElement('textarea');
  private preview = document.createElement('div');
  private rendered = false;
  private mode?: HTMLButtonElement;
  private scale = 1;
  private saving = false;
  private drawGeneration = 0;
  private imageBust = 0;
  dirty = false;
  constructor(private file: FileContent, private changed: () => void, private status: (message: string) => void) {
    this.element.className = 'editor-body';
    const image = isImage(file.path);
    const code = isCodeFile(file.path);
    const canRender = image || code || /\.(md|markdown|html?|json|jsonl|ndjson|csv|tsv|log)$/i.test(file.path);
    const pathBar = document.createElement('div');
    pathBar.className = 'editor-path-bar';
    const pathText = document.createElement('span');
    pathText.className = 'editor-path-text';
    pathText.textContent = file.path;
    pathText.title = file.path;
    const copyPath = iconControl(button('', () => {
      void copyText(this.file.path).then((ok) => {
        if (!ok) return;
        this.status('Copied ' + this.file.path);
        copyPath.classList.add('copied');
        window.setTimeout(() => copyPath.classList.remove('copied'), 1200);
      });
    }), 'Copy full path', 'copy');
    pathText.onclick = () => copyPath.click();
    const refreshBtn = iconControl(button('', () => void this.reload()), 'Refresh file', 'refresh');
    pathBar.append(pathText);
    if (canRender && !image) {
      this.mode = button('</>', () => this.toggle(), 'Show source / rendered · Ctrl/⌘+L');
      this.mode.className = 'editor-mode-btn';
      this.mode.setAttribute('aria-label', 'Show source');
      pathBar.append(this.mode);
    }
    if (image) {
      pathBar.append(
        button('−', () => this.zoom(-0.1), 'Zoom out'),
        button('100%', () => { this.scale = 1; this.zoom(0); }, 'Reset zoom'),
        button('+', () => this.zoom(0.1), 'Zoom in'),
      );
    }
    pathBar.append(refreshBtn, copyPath);
    this.preview.className = 'rendered-view';
    this.preview.setAttribute('aria-label', 'Rendered file');
    this.preview.hidden = true;
    this.text.spellcheck = false;
    this.text.setAttribute('aria-label', 'File content');
    this.text.value = file.content;
    this.text.oninput = () => { this.dirty = this.text.value !== this.file.content; changed(); };
    this.element.tabIndex = -1;
    this.element.onkeydown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !image) { event.preventDefault(); void this.save(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l' && canRender && !image) { event.preventDefault(); this.toggle(); }
    };
    this.element.oncontextmenu = (event) => menu(event, [
      { label: 'Refresh', action: () => void this.reload() },
      { label: 'Download', action: () => void downloadFile(this.file.path).catch((err) => this.status((err as Error).message)) },
      { label: 'Copy full path', action: () => void copyText(this.file.path).then((ok) => { if (ok) this.status('Copied ' + this.file.path); }) },
      ...(!image ? [{ label: 'Save', hint: 'Ctrl/⌘+S', action: () => void this.save() }] : []),
      ...(canRender && !image ? [{ label: this.rendered ? 'Show source' : 'Show rendered', hint: 'Ctrl/⌘+L', action: () => this.toggle() }] : []),
      ...(image ? [{ label: 'Reset zoom', hint: 'Ctrl+scroll', action: () => { this.scale = 1; this.zoom(0); } }] : []),
    ]);
    this.text.onkeydown = (event) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        this.text.setRangeText('  ', this.text.selectionStart, this.text.selectionEnd, 'end');
        this.text.dispatchEvent(new Event('input'));
      }
    };
    this.preview.addEventListener('wheel', (event) => {
      if (image && event.ctrlKey) { event.preventDefault(); this.zoom(event.deltaY < 0 ? 0.1 : -0.1); }
    }, { passive: false });
    this.element.append(pathBar, this.text, this.preview);
    if (canRender) this.toggle();
  }
  private zoom(delta: number) {
    this.scale = Math.max(0.1, Math.min(5, this.scale + delta));
    const image = this.preview.querySelector('img');
    if (image) { image.style.maxWidth = 'none'; image.style.width = (image.naturalWidth * this.scale) + 'px'; }
  }
  private async toggle() {
    this.rendered = !this.rendered;
    this.text.hidden = this.rendered;
    this.preview.hidden = !this.rendered;
    this.mode?.setAttribute('aria-pressed', String(!this.rendered));
    this.mode?.setAttribute('aria-label', this.rendered ? 'Show source' : 'Show rendered');
    if (!this.rendered) { this.text.focus(); return; }
    await this.draw();
  }
  async reload() {
    if (isImage(this.file.path)) {
      this.imageBust = Date.now();
      if (this.rendered) await this.draw();
      this.status('Refreshed ' + this.file.path);
      return;
    }
    if (this.dirty && !confirm('Discard unsaved changes and reload from disk?')) return;
    try {
      const latest = await api<FileContent>('/api/file?path=' + encodeURIComponent(this.file.path));
      this.file = latest;
      this.text.value = latest.content;
      this.dirty = false;
      this.changed();
      if (this.rendered) await this.draw();
      this.status('Refreshed ' + this.file.path);
    } catch (error) {
      this.status((error as Error).message);
    }
  }
  private async draw() {
    const generation = ++this.drawGeneration;
    this.preview.replaceChildren();
    const content = this.text.value;
    try {
      if (isImage(this.file.path)) {
        const image = document.createElement('img');
        const url = await previewUrl(this.file.path);
        if (generation !== this.drawGeneration) return;
        image.src = this.imageBust ? `${url}${url.includes('?') ? '&' : '?'}t=${this.imageBust}` : url;
        image.alt = this.file.path.split('/').pop() || '';
        image.onerror = () => this.status('Image could not be loaded: ' + this.file.path);
        this.preview.classList.add('image-view');
        this.preview.append(image);
      } else if (/\.(md|markdown|html?)$/i.test(this.file.path)) {
        const frame = document.createElement('iframe');
        frame.title = 'Rendered file';
        const html = /\.html?$/i.test(this.file.path);
        frame.setAttribute('sandbox', html ? 'allow-scripts allow-downloads' : 'allow-downloads');
        const base = new URL(await previewUrl(this.file.path), location.origin).href;
        if (generation !== this.drawGeneration) return;
        frame.srcdoc = html ? '<base href="' + base + '">' + content : renderMarkdownDocument(content, base);
        this.preview.append(frame);
      } else if (/\.json$/i.test(this.file.path)) {
        this.preview.append(jsonTree(JSON.parse(content)));
      } else if (/\.(jsonl|ndjson)$/i.test(this.file.path)) {
        for (const [index, line] of content.split(/\r?\n/).entries()) {
          if (!line.trim()) continue;
          const card = document.createElement('article');
          card.className = 'jsonl-card';
          try { card.append(jsonTree(JSON.parse(line), 'Record ' + (index + 1))); }
          catch { card.textContent = line; }
          this.preview.append(card);
        }
        requestAnimationFrame(() => { this.preview.scrollTop = this.preview.scrollHeight; });
      } else if (/\.(csv|tsv)$/i.test(this.file.path)) {
        this.preview.append(table(content, this.file.path));
      } else if (isCodeFile(this.file.path)) {
        this.preview.append(renderCode(content, this.file.path));
      } else {
        const log = document.createElement('pre');
        log.textContent = content;
        this.preview.append(log);
      }
    } catch (error) {
      this.preview.textContent = (error as Error).message;
      this.status('Cannot render ' + this.file.path + '. Source is available.');
    }
  }
  snapshot() { return { file: this.file, content: this.text.value }; }
  sync(state: ReturnType<EditorPanel['snapshot']>) {
    const changed = this.text.value !== state.content;
    this.file = state.file;
    if (changed) this.text.value = state.content;
    this.dirty = this.text.value !== this.file.content;
    if (changed && this.rendered) void this.draw();
  }
  async save() {
    if (this.saving || isImage(this.file.path)) return;
    this.saving = true;
    const content = this.text.value;
    try {
      this.file = await api<FileContent>('/api/file', { method: 'PUT', body: JSON.stringify({ ...this.file, content }) });
      this.dirty = this.text.value !== this.file.content;
      this.changed();
      this.status('Saved ' + this.file.path);
    } catch (error) { this.status((error as Error).message); }
    finally { this.saving = false; }
  }
}
