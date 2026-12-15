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

type Lang = 'py' | 'js' | 'go' | 'rust' | 'c' | 'sh' | 'css' | 'sql' | 'yaml' | 'swift' | 'java' | 'rb' | 'xml';

const EXT_MAP: Record<string, Lang> = {
  py: 'py', pyw: 'py', pyi: 'py',
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', mts: 'js', cts: 'js', tsx: 'js',
  go: 'go',
  rs: 'rust',
  c: 'c', h: 'c', cpp: 'c', cc: 'c', cxx: 'c', hpp: 'c',
  sh: 'sh', bash: 'sh', zsh: 'sh', env: 'sh',
  css: 'css', scss: 'css', less: 'css',
  sql: 'sql',
  yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', conf: 'yaml',
  swift: 'swift',
  java: 'java', kt: 'java', kts: 'java', scala: 'java',
  rb: 'rb', php: 'js',
  xml: 'xml', plist: 'xml',
};

const KEYWORDS: Record<Lang, Set<string>> = {
  py: new Set(['and','as','assert','async','await','break','class','continue','def','del','elif','else','except','False','finally','for','from','global','if','import','in','is','lambda','None','nonlocal','not','or','pass','raise','return','True','try','while','with','yield','match','case']),
  js: new Set(['as','async','await','break','case','catch','class','const','continue','debugger','default','delete','do','else','enum','export','extends','false','finally','for','from','function','get','if','implements','import','in','instanceof','interface','let','new','null','of','package','private','protected','public','readonly','return','set','static','super','switch','this','throw','true','try','type','typeof','undefined','var','void','while','with','yield']),
  go: new Set(['break','case','chan','const','continue','default','defer','else','fallthrough','false','for','func','go','goto','if','import','interface','iota','map','nil','package','range','return','select','struct','switch','true','type','var']),
  rust: new Set(['as','async','await','break','const','continue','crate','dyn','else','enum','extern','false','fn','for','if','impl','in','let','loop','match','mod','move','mut','pub','ref','return','self','Self','static','struct','super','trait','true','type','unsafe','use','where','while']),
  c: new Set(['auto','bool','break','case','catch','char','class','const','constexpr','continue','default','delete','do','double','else','enum','explicit','extern','false','float','for','friend','goto','if','include','inline','int','long','namespace','new','nullptr','operator','private','protected','public','register','return','short','signed','sizeof','static','struct','switch','template','this','throw','true','try','typedef','typename','union','unsigned','using','virtual','void','volatile','while']),
  sh: new Set(['case','do','done','elif','else','esac','export','fi','for','function','if','in','local','readonly','return','select','set','shift','then','trap','unset','until','while','true','false']),
  css: new Set(['important','from','to','and','not','only','media','keyframes','import','supports','layer','root']),
  sql: new Set(['SELECT','FROM','WHERE','JOIN','LEFT','RIGHT','INNER','OUTER','ON','AS','INSERT','INTO','VALUES','UPDATE','SET','DELETE','CREATE','TABLE','INDEX','DROP','ALTER','GROUP','BY','ORDER','HAVING','LIMIT','OFFSET','DISTINCT','UNION','ALL','AND','OR','NOT','NULL','IS','IN','EXISTS','CASE','WHEN','THEN','ELSE','END','PRIMARY','KEY','FOREIGN','REFERENCES','DEFAULT','TRUE','FALSE']),
  yaml: new Set(['true','false','null','yes','no','on','off']),
  swift: new Set(['actor','as','async','await','break','case','catch','class','continue','default','defer','do','else','enum','extension','false','fileprivate','final','for','func','guard','if','import','in','init','internal','is','let','nil','open','operator','override','private','protocol','public','repeat','return','self','Self','static','struct','subscript','super','switch','throw','throws','true','try','typealias','var','weak','where','while']),
  java: new Set(['abstract','assert','boolean','break','byte','case','catch','char','class','const','continue','default','do','double','else','enum','extends','false','final','finally','float','for','if','implements','import','instanceof','int','interface','long','native','new','null','package','private','protected','public','return','short','static','super','switch','synchronized','this','throw','throws','transient','true','try','val','var','void','volatile','while','fun','object','when']),
  rb: new Set(['BEGIN','END','alias','and','begin','break','case','class','def','defined?','do','else','elsif','end','ensure','false','for','if','in','module','next','nil','not','or','redo','rescue','retry','return','self','super','then','true','undef','unless','until','when','while','yield']),
  xml: new Set([]),
};

export function codeLanguage(filePath: string): Lang | undefined {
  const base = (filePath.split('/').pop() || '').toLowerCase();
  if (base === 'dockerfile' || base === 'makefile' || base.endsWith('.mk')) return 'sh';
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
  const hashComment = lang === 'py' || lang === 'sh' || lang === 'yaml' || lang === 'rb';
  const slashComment = lang === 'js' || lang === 'go' || lang === 'rust' || lang === 'c' || lang === 'css' || lang === 'swift' || lang === 'java';
  const dashComment = lang === 'sql';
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
    if ((slashComment && ch === '/' && next === '/') || (hashComment && ch === '#') || (dashComment && ch === '-' && next === '-')) {
      appendSpan(parent, 'comment', line.slice(i));
      return false;
    }
    if (lang === 'xml' && ch === '<') {
      const end = line.indexOf('>', i);
      if (end !== -1) {
        appendSpan(parent, 'keyword', line.slice(i, end + 1));
        i = end + 1;
        continue;
      }
    }
    if (ch === '"' || ch === "'" || (ch === '`' && (lang === 'js' || lang === 'go' || lang === 'sh'))) {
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
    if (ch === '@' && /[A-Za-z_]/.test(next)) {
      let j = i + 1;
      while (j < line.length && /[\w.]/.test(line[j])) j++;
      appendSpan(parent, 'meta', line.slice(i, j));
      i = j;
      continue;
    }
    if (/\d/.test(ch) && (i === 0 || !/[A-Za-z_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxXoObB._]/.test(line[j])) j++;
      appendSpan(parent, 'number', line.slice(i, j));
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[\w$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      const isKey = lang === 'sql' ? keywords.has(word.toUpperCase()) : keywords.has(word);
      if (isKey) {
        appendSpan(parent, 'keyword', word);
      } else if (lang === 'yaml' && line[j] === ':') {
        appendSpan(parent, 'prop', word);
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
    while (j < line.length && !/[A-Za-z0-9_$"'`@#<\-\/]/.test(line[j])) j++;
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
