/**
 * Minimal dependency-free markdown renderer for API workspace documentation.
 *
 * Every line is HTML-escaped BEFORE markdown tags are added, so raw HTML in the
 * source can never pass through. The output is additionally sanitized with
 * DOMPurify in `MarkdownView` (defense in depth).
 *
 * Supported: headings, paragraphs, bold/italic/strikethrough, inline code,
 * links, fenced code blocks, unordered/ordered lists, blockquotes and hr.
 * Not supported (by design, keep it small): tables, nested lists, images.
 */

const escapeHtml = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

/** Inline markdown. Code spans are protected first so their content stays literal. */
const renderInline = (text: string): string => {
    const codeSpans: string[] = [];
    const withPlaceholders = text.replace(/`([^`]+)`/g, (_match, code: string) => {
        codeSpans.push(code);
        return `\u0000CODE${codeSpans.length - 1}\u0000`;
    });

    const escaped = escapeHtml(withPlaceholders)
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_]+)__/g, '<strong>$1</strong>')
        .replace(/~~([^~]+)~~/g, '<del>$1</del>')
        .replace(/(^|[^\w*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
        .replace(/(^|[^\w_])_([^_\n]+)_/g, '$1<em>$2</em>');

    return escaped.replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => {
        const code = codeSpans[Number(index)] ?? '';
        return `<code>${escapeHtml(code)}</code>`;
    });
};

export function renderMarkdown(markdown: string): string {
    const lines = (markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const html: string[] = [];
    let paragraph: string[] = [];
    let listType: 'ul' | 'ol' | null = null;
    let inCode = false;
    let codeLines: string[] = [];

    const closeParagraph = () => {
        if (paragraph.length) {
            html.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
            paragraph = [];
        }
    };
    const closeList = () => {
        if (listType) {
            html.push(`</${listType}>`);
            listType = null;
        }
    };

    for (const line of lines) {
        // Fenced code blocks (```lang)
        if (inCode) {
            if (/^```/.test(line)) {
                html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
                inCode = false;
                codeLines = [];
            } else {
                codeLines.push(line);
            }
            continue;
        }
        if (/^```/.test(line)) {
            closeParagraph();
            closeList();
            inCode = true;
            continue;
        }

        if (!line.trim()) {
            closeParagraph();
            closeList();
            continue;
        }

        const heading = line.match(/^(#{1,6})\s+(.*)$/);
        if (heading) {
            closeParagraph();
            closeList();
            const level = heading[1].length;
            html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
            continue;
        }

        if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
            closeParagraph();
            closeList();
            html.push('<hr />');
            continue;
        }

        const quote = line.match(/^>\s?(.*)$/);
        if (quote) {
            closeParagraph();
            closeList();
            html.push(`<blockquote>${renderInline(quote[1])}</blockquote>`);
            continue;
        }

        const unordered = line.match(/^\s*[-*+]\s+(.*)$/);
        const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
        if (unordered || ordered) {
            closeParagraph();
            const type = unordered ? 'ul' : 'ol';
            if (listType !== type) {
                closeList();
                html.push(`<${type}>`);
                listType = type;
            }
            html.push(`<li>${renderInline((unordered ?? ordered)![1])}</li>`);
            continue;
        }

        if (listType) closeList();
        paragraph.push(line.trim());
    }

    if (inCode) html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    closeParagraph();
    closeList();

    return html.join('\n');
}
