export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* Fallback below for non-secure or restricted contexts. */ }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

type Lang = 'go' | 'js' | 'py' | 'r';

const EXT_MAP: Record<string, Lang> = {
  go: 'go',
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', mts: 'js', cts: 'js', tsx: 'js',
  py: 'py', pyw: 'py', pyi: 'py',
  r: 'r',
};

const KEYWORDS: Record<Lang, Set<string>> = {
  go: new Set(['break','case','chan','const','continue','default','defer','else','fallthrough','false','for','func','go','goto','if','import','interface','iota','map','nil','package','range','return','select','struct','switch','true','type','var']),
  js: new Set(['as','async','await','break','case','catch','class','const','continue','debugger','default','delete','do','else','enum','export','extends','false','finally','for','from','function','get','if','implements','import','in','instanceof','interface','let','new','null','of','package','private','protected','public','readonly','return','set','static','super','switch','this','throw','true','try','type','typeof','undefined','var','void','while','with','yield']),
  py: new Set(['and','as','assert','async','await','break','class','continue','def','del','elif','else','except','False','finally','for','from','global','if','import','in','is','lambda','None','nonlocal','not','or','pass','raise','return','True','try','while','with','yield','match','case']),
  r: new Set(['if','else','repeat','while','function','for','in','next','break','TRUE','FALSE','NULL','Inf','NaN','NA','NA_integer_','NA_real_','NA_complex_','NA_character_','return','library','require']),
};

export function codeLanguage(filePath: string): Lang | undefined {
  const base = (filePath.split('/').pop() || '').toLowerCase();
  const ext = base.includes('.') ? base.split('.').pop() || '' : '';
  return EXT_MAP[ext];
}

export const isCodeFile = (filePath: string) => Boolean(codeLanguage(filePath));

function appendSpan(parent: HTMLElement, cls: string, text: string) {
  if (!text) return;
  if (!cls) { parent.append(document.createTextNode(text)); return; }
  const span = document.createElement('span');
  span.className = 'tok-' + cls;
  span.textContent = text;
  parent.append(span);
}

function highlightLine(parent: HTMLElement, line: string, lang: Lang, inBlockComment: boolean): boolean {
  const hashComment = lang === 'py' || lang === 'r';
  const slashComment = lang === 'js' || lang === 'go';
  const keywords = KEYWORDS[lang];
  let i = 0;

  while (i < line.length) {
    if (inBlockComment) {
      const end = line.indexOf('*/', i);
      if (end === -1) { appendSpan(parent, 'comment', line.slice(i)); return true; }
      appendSpan(parent, 'comment', line.slice(i, end + 2));
      i = end + 2;
      inBlockComment = false;
      continue;
    }
    const ch = line[i];
    const next = line[i + 1] || '';

    if (slashComment && ch === '/' && next === '*') {
      const end = line.indexOf('*/', i + 2);
      if (end === -1) { appendSpan(parent, 'comment', line.slice(i)); return true; }
      appendSpan(parent, 'comment', line.slice(i, end + 2));
      i = end + 2;
      continue;
    }
    if ((slashComment && ch === '/' && next === '/') || (hashComment && ch === '#')) {
      appendSpan(parent, 'comment', line.slice(i));
      return false;
    }
    if (ch === '"' || ch === "'" || (ch === '`' && (lang === 'js' || lang === 'go' || lang === 'r'))) {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\' && quote !== '`') { j += 2; continue; }
        if (line[j] === quote) { j++; break; }
        j++;
      }
      appendSpan(parent, 'string', line.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '@' && lang === 'py' && /[A-Za-z_]/.test(next)) {
      let j = i + 1;
      while (j < line.length && /[\w.]/.test(line[j])) j++;
      appendSpan(parent, 'meta', line.slice(i, j));
      i = j;
      continue;
    }
    if (/\d/.test(ch) && (i === 0 || !/[A-Za-z_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxXoObB._L]/.test(line[j])) j++;
      appendSpan(parent, 'number', line.slice(i, j));
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && (lang === 'r' ? /[\w$.]/ : /[\w$]/).test(line[j])) j++;
      const word = line.slice(i, j);
      if (keywords.has(word)) {
        appendSpan(parent, 'keyword', word);
      } else if (line[j] === '(') {
        appendSpan(parent, 'fn', word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
        appendSpan(parent, 'type', word);
      } else {
        appendSpan(parent, '', word);
      }
      i = j;
      continue;
    }
    let j = i + 1;
    while (j < line.length && !/[A-Za-z0-9_$"'`@#\/]/.test(line[j])) j++;
    appendSpan(parent, '', line.slice(i, j));
    i = j;
  }
  return false;
}

export function renderCode(content: string, filePath: string): HTMLElement {
  const lang = codeLanguage(filePath) || 'js';
  const container = document.createElement('div');
  container.className = 'code-view';
  const lines = content.split(/\r?\n/);
  const maxLines = 10000;
  let inBlock = false;
  for (let index = 0; index < Math.min(lines.length, maxLines); index++) {
    const row = document.createElement('div');
    row.className = 'code-row';
    const num = document.createElement('span');
    num.className = 'code-ln';
    num.textContent = String(index + 1);
    const code = document.createElement('span');
    code.className = 'code-line';
    if (lines[index].length > 0) {
      inBlock = highlightLine(code, lines[index], lang, inBlock);
    } else {
      code.textContent = ' ';
    }
    row.append(num, code);
    container.append(row);
  }
  if (lines.length > maxLines) {
    const note = document.createElement('div');
    note.className = 'code-truncated';
    note.textContent = `Showing first ${maxLines} of ${lines.length} lines. Switch to Source (</>) to view all.`;
    container.append(note);
  }
  return container;
}
