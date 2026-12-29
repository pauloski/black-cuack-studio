/* Serializador mínimo Portable Text → HTML, sin dependencias (corre en Workers).
   Cubre lo que produce la migración desde el RichText de Contentful:
   bloques normal/h1-6/blockquote, listas bullet/number, marcas
   strong/em/underline/code y links (markDefs). Suficiente para los "details"
   de producto; si aparece algo no contemplado, degrada a texto plano. */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const MARK_TAG = { strong: 'strong', em: 'em', underline: 'u', code: 'code' };

function renderSpan(span, markDefs) {
  let html = esc(span.text);
  const marks = span.marks || [];
  // Envuelve de adentro hacia afuera; los links (markDef) por su _key.
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i];
    if (MARK_TAG[m]) {
      html = '<' + MARK_TAG[m] + '>' + html + '</' + MARK_TAG[m] + '>';
    } else {
      const def = markDefs.find((d) => d._key === m);
      if (def && def._type === 'link' && def.href) {
        html = '<a href="' + esc(def.href) + '" rel="noopener" target="_blank">' + html + '</a>';
      }
    }
  }
  return html;
}

function renderChildren(block) {
  const defs = block.markDefs || [];
  return (block.children || [])
    .filter((c) => c._type === 'span')
    .map((c) => renderSpan(c, defs))
    .join('');
}

function blockTag(style) {
  if (/^h[1-6]$/.test(style || '')) return style;
  if (style === 'blockquote') return 'blockquote';
  return 'p';
}

export function portableTextToHtml(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return '';
  let html = '';
  let listType = null; // 'bullet' | 'number'

  const closeList = () => {
    if (listType) { html += listType === 'number' ? '</ol>' : '</ul>'; listType = null; }
  };

  for (const block of blocks) {
    if (!block || block._type !== 'block') { closeList(); continue; }

    if (block.listItem) {
      const want = block.listItem; // 'bullet' | 'number'
      if (listType !== want) { closeList(); html += want === 'number' ? '<ol>' : '<ul>'; listType = want; }
      html += '<li>' + renderChildren(block) + '</li>';
    } else {
      closeList();
      const tag = blockTag(block.style);
      html += '<' + tag + '>' + renderChildren(block) + '</' + tag + '>';
    }
  }
  closeList();
  return html;
}
