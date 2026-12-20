import katex from 'katex';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 轻量离线 Markdown + KaTeX + 思源双链 `((id "anchor"))` / `#tag#` 渲染器
 * 零外部网络请求，先转义 HTML 再注入受控标签以彻底杜绝 XSS。
 */
export function renderMathMarkdownHtml(markdown: string): string {
  if (!markdown || !markdown.trim()) {
    return '';
  }

  const tokens: string[] = [];
  const stash = (html: string): string => {
    const id = `@@TKN_${tokens.length}@@`;
    tokens.push(html);
    return id;
  };

  let src = markdown.replace(/\r\n/g, '\n');

  // 1. 提取多行代码块 ```lang ... ```
  src = src.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_m, _lang, code) =>
    stash(`<pre class="md-code-block"><code>${escapeHtml(String(code).trimEnd())}</code></pre>`)
  );

  // 2. 提取块级公式 $$ ... $$ 与 \[ ... \]
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex) =>
    stash(
      `<div class="md-math-display">${katex.renderToString(String(tex).trim(), {
        displayMode: true,
        throwOnError: false,
      })}</div>`
    )
  );
  src = src.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex) =>
    stash(
      `<div class="md-math-display">${katex.renderToString(String(tex).trim(), {
        displayMode: true,
        throwOnError: false,
      })}</div>`
    )
  );

  // 3. 提取行内代码 `...`
  src = src.replace(/`([^`\n]+)`/g, (_m, code) =>
    stash(`<code class="md-inline-code">${escapeHtml(String(code))}</code>`)
  );

  // 4. 提取行内公式 $...$ 与 \(...\)
  src = src.replace(/\\\((.+?)\\\)/g, (_m, tex) =>
    stash(
      katex.renderToString(String(tex).trim(), {
        displayMode: false,
        throwOnError: false,
      })
    )
  );
  src = src.replace(/(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (_m, pre, tex) =>
    `${String(pre)}${stash(
      katex.renderToString(String(tex).trim(), {
        displayMode: false,
        throwOnError: false,
      })
    )}`
  );

  // 5. 提取思源原生块引用 ((block_id "Anchor Text"))
  src = src.replace(
    /\(\(([0-9]{14}-[a-z0-9]{7})\s+["']([^"'\n]+)["']\)\)/gi,
    (_m, blockId, anchor) =>
      stash(
        `<a class="md-siyuan-ref" href="siyuan://blocks/${escapeHtml(
          String(blockId)
        )}" data-block-id="${escapeHtml(String(blockId))}" title="思源块引用: ${escapeHtml(
          String(blockId)
        )}">${escapeHtml(String(anchor))}</a>`
      )
  );

  // 6. 对普通文本统一做 HTML 安全转义
  let safe = escapeHtml(src);

  // 7. 思源标签 #tag#、加粗 **...**、斜体 *...*
  safe = safe.replace(
    /(^|\s)#([^\s#<>&]+)#/g,
    '$1<span class="md-siyuan-tag">#$2#</span>'
  );
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

  // 8. 逐行组装标题、引用、列表与段落
  const outLines: string[] = [];
  let inList = false;

  for (const rawLine of safe.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (inList) {
        outLines.push('</ul>');
        inList = false;
      }
      continue;
    }

    if (/^@@TKN_\d+@@$/.test(trimmed)) {
      if (inList) {
        outLines.push('</ul>');
        inList = false;
      }
      outLines.push(trimmed);
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      if (inList) {
        outLines.push('</ul>');
        inList = false;
      }
      const lvl = Math.min(4, hMatch[1].length + 1);
      outLines.push(`<h${lvl} class="md-heading">${hMatch[2]}</h${lvl}>`);
      continue;
    }

    const liMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);
    if (liMatch) {
      if (!inList) {
        outLines.push('<ul class="md-list">');
        inList = true;
      }
      outLines.push(`<li>${liMatch[1]}</li>`);
      continue;
    }

    if (inList) {
      outLines.push('</ul>');
      inList = false;
    }

    if (trimmed.startsWith('&gt;')) {
      outLines.push(
        `<blockquote class="md-quote">${trimmed.replace(/^&gt;\s?/, '')}</blockquote>`
      );
      continue;
    }

    outLines.push(`<p class="md-para">${trimmed}</p>`);
  }

  if (inList) {
    outLines.push('</ul>');
  }

  // 9. 还原安全渲染好的 KaTeX / 代码块占位符
  let html = outLines.join('\n');
  tokens.forEach((tkHtml, idx) => {
    html = html.replace(`@@TKN_${idx}@@`, () => tkHtml);
  });
  return html;
}
