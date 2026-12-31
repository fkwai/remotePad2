import { Marked } from 'marked';
import katex from 'katex';
import katexCssUrl from 'katex/dist/katex.min.css?url';

const md = new Marked();

md.use({
  extensions: [
    {
      name: 'blockMath',
      level: 'block',
      start(src: string) {
        const idx = src.search(/\$\$|\\\[/);
        return idx >= 0 ? idx : undefined;
      },
      tokenizer(src: string) {
        const dollar = /^[ \t]*\$\$([\s\S]+?)\$\$[ \t]*(?:\r?\n|$)/.exec(src);
        if (dollar) {
          return { type: 'blockMath', raw: dollar[0], text: dollar[1].trim() };
        }
        const bracket = /^[ \t]*\\\[([\s\S]+?)\\\][ \t]*(?:\r?\n|$)/.exec(src);
        if (bracket) {
          return { type: 'blockMath', raw: bracket[0], text: bracket[1].trim() };
        }
        return undefined;
      },
      renderer(token) {
        return '<div class="math-block">' + katex.renderToString(token.text, { displayMode: true, throwOnError: false }) + '</div>\n';
      },
    },
    {
      name: 'inlineMath',
      level: 'inline',
      start(src: string) {
        const idx = src.search(/\$|\\\(/);
        return idx >= 0 ? idx : undefined;
      },
      tokenizer(src: string) {
        // Inline display math $$...$$ inside a paragraph
        const dbl = /^\$\$([\s\S]+?)\$\$/.exec(src);
        if (dbl) {
          return { type: 'inlineMath', raw: dbl[0], text: dbl[1].trim(), display: true };
        }
        // Standard inline math $...$ (allows inner whitespace if it looks like LaTeX; avoids plain currency like "$5 and $10")
        const sgl = /^\$(?!\$)((?:\\.|[^$\\\n])+?)\$(?!\$)/.exec(src);
        if (sgl) {
          const inner = sgl[1];
          const trimmed = inner.trim();
          const hasOuterSpace = /^\s|\s$/.test(inner);
          const looksCurrency = /^\d[\d,.]*\s/.test(trimmed);
          if (trimmed && !looksCurrency && (!hasOuterSpace || /[\\^_=+\-*/()[\]{}]/.test(trimmed))) {
            return { type: 'inlineMath', raw: sgl[0], text: trimmed, display: false };
          }
        }
        // \( ... \)
        const paren = /^\\\(([\s\S]+?)\\\)/.exec(src);
        if (paren) {
          return { type: 'inlineMath', raw: paren[0], text: paren[1].trim(), display: false };
        }
        return undefined;
      },
      renderer(token) {
        return katex.renderToString(token.text, { displayMode: Boolean(token.display), throwOnError: false });
      },
    },
  ],
});

export function renderMarkdownDocument(content: string, baseHref: string): string {
  const cssHref = new URL(katexCssUrl, location.href).href;
  const style =
    '<link rel="stylesheet" href="' + cssHref + '">' +
    '<style>body{font:13px/1.65 system-ui;margin:16px;overflow-wrap:anywhere;color:#dce2e6;background:#191c1f}' +
    'h1{font-size:22px}h2{font-size:18px}pre{overflow:auto;padding:10px;background:#111416}' +
    'code{font:12px/1.6 monospace}img{max-width:100%}a{color:#a6d3b4}' +
    'table{border-collapse:collapse}td,th{border:1px solid #485058;padding:5px 10px}' +
    '.math-block{overflow-x:auto;margin:12px 0;text-align:center}.katex{font-size:1.08em}</style>';
  return '<base href="' + baseHref + '">' + style + md.parse(content, { async: false });
}
