/**
 * Dependency-light, in-process HTML -> PDF renderer built on pdf-lib.
 *
 * This is intentionally NOT a general browser engine. It implements the small
 * subset of HTML/CSS that PDFService's own templates use (headings, paragraphs,
 * divs, spans, simple tables, inline styles and a <style> block) so PDF
 * generation never needs Chromium/Gotenberg or any network call.
 *
 * Unsupported CSS is ignored gracefully. Text is drawn with pdf-lib's built-in
 * Helvetica StandardFonts, so no font files or native modules are required.
 */
import { PDFDocument, PDFPage, PDFFont, RGB, rgb, StandardFonts } from 'pdf-lib';

const PX = 0.75; // 1 CSS px -> 0.75 PDF points
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MAX_NODES = 20000;

// ---------------------------------------------------------------------------
// Tiny DOM parser
// ---------------------------------------------------------------------------

interface DomNode {
    tag: string;
    attrs: Record<string, string>;
    children: DomNode[];
    parent?: DomNode;
    text: string;
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr']);
const BLOCK_TAGS = new Set([
    'div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
    'ul', 'ol', 'li', 'section', 'article', 'header', 'footer', 'nav', 'aside', 'main', 'form', 'pre',
    'blockquote', 'figure', 'details', 'summary', 'address', 'dl', 'dt', 'dd', 'hr', 'body', 'html',
]);
const INLINE_TAGS = new Set(['span', 'b', 'strong', 'i', 'em', 'a', 'small', 'u', 's', 'label', 'code', 'sub', 'sup', 'font', 'br', 'img', '#text']);

function node(tag: string, attrs: Record<string, string> = {}, parent?: DomNode): DomNode {
    return { tag, attrs, children: [], parent, text: '' };
}

function decodeEntities(input: string): string {
    return input
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0?39;|&apos;/gi, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeChar(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec: string) => safeChar(parseInt(dec, 10)));
}

function safeChar(code: number): string {
    if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return '';
    try { return String.fromCodePoint(code); } catch { return ''; }
}

function findTagEnd(html: string, from: number): number {
    let quote = '';
    for (let i = from; i < html.length; i++) {
        const ch = html[i];
        if (quote) {
            if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '>') {
            return i;
        }
    }
    return -1;
}

function parseTag(text: string): { name: string; attrs: Record<string, string> } {
    const attrs: Record<string, string> = {};
    const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let match: RegExpExecArray | null;
    let name = '';
    while ((match = re.exec(text)) !== null) {
        if (!name) { name = match[1].toLowerCase(); continue; }
        attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
    }
    return { name, attrs };
}

function parseHtml(html: string): DomNode {
    const root = node('body');
    const stack: DomNode[] = [root];
    let count = 0;
    let i = 0;

    const addText = (raw: string) => {
        if (!raw || stack.length === 0 || count > MAX_NODES) return;
        const text = decodeEntities(raw);
        if (!text) return;
        stack[stack.length - 1].children.push({ ...node('#text', {}, stack[stack.length - 1]), text });
        count++;
    };
    const closeTo = (name: string) => {
        for (let s = stack.length - 1; s > 0; s--) {
            if (stack[s].tag === name) { stack.length = s; return; }
        }
    };

    while (i < html.length && count <= MAX_NODES) {
        const lt = html.indexOf('<', i);
        if (lt < 0) { addText(html.slice(i)); break; }
        if (lt > i) addText(html.slice(i, lt));

        if (html.startsWith('<!--', lt)) {
            const end = html.indexOf('-->', lt + 4);
            i = end < 0 ? html.length : end + 3;
            continue;
        }
        if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
            const end = html.indexOf('>', lt + 2);
            i = end < 0 ? html.length : end + 1;
            continue;
        }
        const gt = findTagEnd(html, lt + 1);
        if (gt < 0) { addText(html.slice(lt)); break; }
        const raw = html.slice(lt + 1, gt).trim();
        i = gt + 1;

        if (raw.startsWith('/')) {
            const name = raw.slice(1).split(/\s/)[0].toLowerCase();
            closeTo(name);
            continue;
        }
        const { name, attrs } = parseTag(raw);
        if (!name) continue;

        // Optional end tags: keep malformed/unclosed template fragments sane.
        if (name === 'tr') closeTo('tr');
        if (name === 'td' || name === 'th') { closeTo('td'); closeTo('th'); }
        if (name === 'li') closeTo('li');
        if (name === 'p') closeTo('p');

        const el = node(name, attrs, stack[stack.length - 1]);
        stack[stack.length - 1].children.push(el);
        count++;

        // <style>/<script> contents are raw text, not markup.
        if (name === 'style' || name === 'script') {
            const closeIdx = html.toLowerCase().indexOf(`</${name}`, i);
            el.text = closeIdx < 0 ? html.slice(i) : html.slice(i, closeIdx);
            i = closeIdx < 0 ? html.length : (html.indexOf('>', closeIdx) + 1 || html.length);
            continue;
        }
        if (!VOID_TAGS.has(name) && !raw.endsWith('/')) stack.push(el);
    }
    return root;
}

// ---------------------------------------------------------------------------
// CSS parsing / style computation
// ---------------------------------------------------------------------------

interface Length { value?: number; percent?: number }

interface BorderSide { width: number; color: RGB }

interface Style {
    fontSize: number;
    lineHeight: number;
    bold: boolean;
    italic: boolean;
    color: RGB;
    bg?: RGB;
    align: 'left' | 'center' | 'right';
    marginTop: number;
    marginBottom: number;
    marginLeft: number;
    marginRight: number;
    paddingTop: number;
    paddingBottom: number;
    paddingLeft: number;
    paddingRight: number;
    borderTop?: BorderSide;
    borderBottom?: BorderSide;
    borderLeft?: BorderSide;
    borderRight?: BorderSide;
    width?: number;
    widthPercent?: number;
    maxHeight?: number;
    maxWidth?: number;
    display: string;
    transform?: 'uppercase' | 'lowercase';
    whiteSpace?: string;
    flex: boolean;
    gap: number;
}

interface CssRule { parts: string[][]; decls: Record<string, string> }

const NAMED_COLORS: Record<string, string> = {
    white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', blue: '#0000ff',
    gray: '#808080', grey: '#808080', transparent: 'transparent', inherit: 'transparent',
};

function parseColor(value: string | undefined): RGB | undefined {
    if (!value) return undefined;
    let s = value.trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'none' || s === 'inherit' || s === 'currentcolor') return undefined;
    s = NAMED_COLORS[s] || s;
    if (s.startsWith('#')) {
        const hex = s.slice(1);
        if (/^[0-9a-f]{3}$/.test(hex)) {
            const [r, g, b] = hex.split('').map(c => parseInt(c + c, 16));
            return rgb(r / 255, g / 255, b / 255);
        }
        if (/^[0-9a-f]{6}$/.test(hex) || /^[0-9a-f]{8}$/.test(hex)) {
            return rgb(
                parseInt(hex.slice(0, 2), 16) / 255,
                parseInt(hex.slice(2, 4), 16) / 255,
                parseInt(hex.slice(4, 6), 16) / 255,
            );
        }
        return undefined;
    }
    const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (m) return rgb(Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255);
    return undefined;
}

function parseLength(value: string | undefined, fontSize: number): Length {
    if (!value) return {};
    const m = String(value).trim().match(/^(-?[\d.]+)\s*(px|pt|em|rem|%|mm|in)?$/i);
    if (!m) return {};
    const n = parseFloat(m[1]);
    if (!Number.isFinite(n)) return {};
    const unit = (m[2] || 'px').toLowerCase();
    if (unit === '%') return { percent: n };
    const factor = unit === 'pt' ? 1 : unit === 'em' || unit === 'rem' ? fontSize : unit === 'mm' ? 2.8346 : unit === 'in' ? 72 : PX;
    return { value: n * factor };
}

function parseCss(css: string): CssRule[] {
    const rules: CssRule[] = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css)) !== null) {
        const selector = m[1].trim();
        if (!selector || selector.startsWith('@') || selector.startsWith('/*')) continue;
        const decls: Record<string, string> = {};
        for (const decl of m[2].split(';')) {
            const idx = decl.indexOf(':');
            if (idx < 0) continue;
            const prop = decl.slice(0, idx).trim().toLowerCase().replace(/!important$/i, '').trim();
            const val = decl.slice(idx + 1).trim().replace(/\s*!important\s*$/i, '');
            if (prop && val) decls[prop] = val;
        }
        if (!Object.keys(decls).length) continue;
        const parts = selector.split(',').map(s => s
            .replace(/::?[\w-]+(\([^)]*\))?/g, '')
            .trim()
            .split(/\s+/)
            .filter(Boolean));
        rules.push({ parts, decls });
    }
    return rules;
}

function matchesPart(el: DomNode, part: string): boolean {
    if (part === '*') return true;
    const tagMatch = part.match(/^[a-zA-Z][\w-]*/);
    if (tagMatch && el.tag !== tagMatch[0].toLowerCase()) return false;
    const classes = Array.from(part.matchAll(/\.([\w-]+)/g), m => m[1]);
    if (classes.some(c => !String(el.attrs.class || '').split(/\s+/).includes(c))) return false;
    const idMatch = part.match(/#([\w-]+)/);
    if (idMatch && el.attrs.id !== idMatch[1]) return false;
    return true;
}

function matchesSelector(el: DomNode, parts: string[]): boolean {
    if (!parts.length || !matchesPart(el, parts[parts.length - 1])) return false;
    let ancestor = el.parent;
    for (let i = parts.length - 2; i >= 0; i--) {
        let found = false;
        while (ancestor) {
            if (matchesPart(ancestor, parts[i])) { found = true; ancestor = ancestor.parent; break; }
            ancestor = ancestor.parent;
        }
        if (!found) return false;
    }
    return true;
}

function baseStyle(): Style {
    return {
        fontSize: 13 * PX, lineHeight: 1.6, bold: false, italic: false,
        color: rgb(0.2, 0.2, 0.2), align: 'left',
        marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0,
        paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0,
        display: 'block', flex: false, gap: 0,
    };
}

function inheritedFrom(parent: Style): Style {
    return {
        ...baseStyle(),
        fontSize: parent.fontSize, lineHeight: parent.lineHeight, bold: parent.bold,
        italic: parent.italic, color: parent.color, align: parent.align,
        transform: parent.transform, whiteSpace: parent.whiteSpace,
    };
}

function applyDecls(style: Style, decls: Record<string, string>): void {
    const fs = () => style.fontSize;
    if (decls['font-size']) {
        const l = parseLength(decls['font-size'], fs());
        if (l.value && l.value >= 4 && l.value <= 96) style.fontSize = l.value;
    }
    if (decls['font-weight']) {
        const w = decls['font-weight'].toLowerCase();
        if (/bold|bolder|[6-9]00/.test(w)) style.bold = true;
        else if (/normal|lighter|[1-5]00/.test(w)) style.bold = false;
    }
    if (decls['font-style']) style.italic = /italic|oblique/.test(decls['font-style'].toLowerCase());
    if (decls['color']) { const c = parseColor(decls['color']); if (c) style.color = c; }
    if (decls['background-color'] || decls['background']) {
        const c = parseColor(decls['background-color'] || decls['background']);
        if (c) style.bg = c;
        else if ((decls['background-color'] || decls['background']).trim() === 'transparent') style.bg = undefined;
    }
    if (decls['text-align']) {
        const a = decls['text-align'].toLowerCase();
        if (a === 'center' || a === 'right' || a === 'left') style.align = a;
        else if (a === 'justify') style.align = 'left';
    }
    const margin = decls['margin'] ? parseLength(decls['margin'], fs()) : undefined;
    if (margin?.value !== undefined) {
        style.marginTop = style.marginBottom = style.marginLeft = style.marginRight = margin.value;
    }
    const padding = decls['padding'] ? parseLength(decls['padding'], fs()) : undefined;
    if (padding?.value !== undefined) {
        style.paddingTop = style.paddingBottom = style.paddingLeft = style.paddingRight = padding.value;
    }
    const setSide = (prop: string, setter: (v: number) => void) => {
        if (!decls[prop]) return;
        const l = parseLength(decls[prop], fs());
        if (l.value !== undefined) setter(l.value);
    };
    setSide('margin-top', v => style.marginTop = v);
    setSide('margin-bottom', v => style.marginBottom = v);
    setSide('margin-left', v => style.marginLeft = v);
    setSide('margin-right', v => style.marginRight = v);
    setSide('padding-top', v => style.paddingTop = v);
    setSide('padding-bottom', v => style.paddingBottom = v);
    setSide('padding-left', v => style.paddingLeft = v);
    setSide('padding-right', v => style.paddingRight = v);

    const border = (value: string | undefined): BorderSide | undefined => {
        if (!value || /none|0\b/.test(value.trim())) return undefined;
        const widthMatch = value.match(/(-?[\d.]+)\s*(px|pt|mm|in)?/);
        const width = widthMatch ? parseLength(widthMatch[0], fs()).value ?? 1 * PX : 1 * PX;
        const color = parseColor(value) || rgb(0.8, 0.8, 0.8);
        return { width: Math.max(0.3, Math.min(width, 4)), color };
    };
    if (decls['border']) {
        const b = border(decls['border']);
        style.borderTop = style.borderBottom = style.borderLeft = style.borderRight = b;
    }
    if (decls['border-top']) style.borderTop = border(decls['border-top']);
    if (decls['border-bottom']) style.borderBottom = border(decls['border-bottom']);
    if (decls['border-left']) style.borderLeft = border(decls['border-left']);
    if (decls['border-right']) style.borderRight = border(decls['border-right']);
    if (decls['border-color']) {
        const c = parseColor(decls['border-color']);
        if (c) for (const side of ['borderTop', 'borderBottom', 'borderLeft', 'borderRight'] as const) {
            if (style[side]) style[side]!.color = c;
        }
    }

    if (decls['width']) {
        const l = parseLength(decls['width'], fs());
        if (l.percent !== undefined) { style.widthPercent = l.percent; style.width = undefined; }
        else if (l.value !== undefined) { style.width = Math.max(1, l.value); style.widthPercent = undefined; }
    }
    if (decls['max-height']) { const l = parseLength(decls['max-height'], fs()); if (l.value) style.maxHeight = l.value; }
    if (decls['max-width']) { const l = parseLength(decls['max-width'], fs()); if (l.value) style.maxWidth = l.value; }
    if (decls['line-height']) {
        const v = decls['line-height'].trim();
        if (/^\d*\.?\d+$/.test(v)) style.lineHeight = Math.max(0.8, Math.min(parseFloat(v), 3));
        else { const l = parseLength(v, fs()); if (l.value) style.lineHeight = Math.max(0.8, Math.min(l.value / style.fontSize, 3)); }
    }
    if (decls['text-transform']) {
        const t = decls['text-transform'].toLowerCase();
        if (t === 'uppercase' || t === 'lowercase') style.transform = t;
        else if (t === 'none') style.transform = undefined;
    }
    if (decls['white-space']) style.whiteSpace = decls['white-space'].toLowerCase();
    if (decls['display']) style.display = decls['display'].toLowerCase();
    if (decls['flex'] || decls['flex-grow']) {
        const f = (decls['flex'] || decls['flex-grow']).trim();
        style.flex = /^\d+$/.test(f) ? Number(f) > 0 : /auto|1|grow/.test(f);
    }
    if (decls['gap']) { const l = parseLength(decls['gap'], fs()); if (l.value) style.gap = l.value; }
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

function sanitizeText(text: string): string {
    const replacements: Record<string, string> = {
        '₹': 'Rs. ', '€': 'EUR ', '–': '-', '—': '-', '−': '-', '•': '-', '·': '-',
        '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '\u00a0': ' ', '\t': ' ',
    };
    let out = '';
    for (const ch of String(text ?? '')) {
        if (replacements[ch] !== undefined) { out += replacements[ch]; continue; }
        const code = ch.codePointAt(0) ?? 0;
        if (code < 32) { out += ' '; continue; }
        // Helvetica uses WinAnsi; anything outside Latin-1 is replaced, never thrown.
        out += code <= 255 ? ch : '?';
    }
    return out.replace(/[ \t]+/g, ' ');
}

interface DrawOp { layer: number; fn: () => void }

interface PendingImage {
    page: PDFPage;
    bytes: Buffer;
    isPng: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
}

function imageDimensions(bytes: Buffer, isPng: boolean): { width: number; height: number } | undefined {
    if (isPng) {
        if (bytes.length > 24 && bytes.toString('ascii', 1, 4) === 'PNG') {
            return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
        }
        return undefined;
    }
    let i = 2;
    while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) { i++; continue; }
        const marker = bytes[i + 1];
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        const len = bytes.readUInt16BE(i + 2);
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
            return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
        }
        i += 2 + len;
    }
    return undefined;
}

interface Token { text: string; style: Style }

interface Run { text: string; style: Style; br?: boolean; image?: DomNode }

interface CellLayout {
    node: DomNode;
    style: Style;
    lines: Token[][];
    width: number;
    height: number;
    header: boolean;
}

interface RowLayout { cells: CellLayout[]; height: number }

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

class HtmlPdfRenderer {
    private doc!: PDFDocument;
    private pages: PDFPage[] = [];
    private ops = new Map<PDFPage, DrawOp[]>();
    private pageTops: number[] = [];
    private fonts!: { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };
    private margin = { top: 30, right: 30, bottom: 30, left: 30 };
    private firstTop: number | null = null;
    private cursorY = 0;
    private noBreak = false;
    private rules: CssRule[] = [];
    private pendingImages: PendingImage[] = [];

    constructor(css: string) {
        this.rules = parseCss(css);
        for (const m of css.matchAll(/@page(?:[^{}]*)\{([^{}]*)\}/gi)) {
            const block = m[1];
            const isFirst = /@page\s*:first/i.test(m[0]);
            const marginDecl = block.match(/margin(?:-top)?\s*:\s*([^;]+)/i);
            if (!marginDecl) continue;
            const parts = marginDecl[1].trim().split(/\s+/).map(p => parseLength(p, 12).value ?? 30);
            if (isFirst) {
                this.firstTop = parts[0];
            } else if (parts.length === 1) {
                this.margin = { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
            } else {
                this.margin = {
                    top: parts[0] ?? 30, right: parts[1] ?? 30,
                    bottom: parts[2] ?? parts[0] ?? 30, left: parts[3] ?? parts[1] ?? 30,
                };
            }
        }
    }

    async init(): Promise<void> {
        this.doc = await PDFDocument.create();
        this.fonts = {
            regular: await this.doc.embedFont(StandardFonts.Helvetica),
            bold: await this.doc.embedFont(StandardFonts.HelveticaBold),
            italic: await this.doc.embedFont(StandardFonts.HelveticaOblique),
            boldItalic: await this.doc.embedFont(StandardFonts.HelveticaBoldOblique),
        };
        this.newPage();
    }

    private newPage(): void {
        const page = this.doc.addPage([A4_WIDTH, A4_HEIGHT]);
        this.pages.push(page);
        this.ops.set(page, []);
        const top = this.pages.length === 1 && this.firstTop !== null ? this.firstTop : this.margin.top;
        this.pageTops.push(top);
        this.cursorY = top;
    }

    private get page(): PDFPage { return this.pages[this.pages.length - 1]; }

    private schedule(layer: number, fn: () => void): void {
        this.ops.get(this.page)!.push({ layer, fn });
    }

    private ensureSpace(height: number): void {
        if (this.noBreak || this.pages.length === 0) return;
        const bottom = A4_HEIGHT - this.margin.bottom;
        if (this.cursorY + height > bottom && this.cursorY > this.pageTops[this.pageTops.length - 1] + 1) {
            this.newPage();
        }
    }

    private fontFor(style: Style): PDFFont {
        if (style.bold && style.italic) return this.fonts.boldItalic;
        if (style.bold) return this.fonts.bold;
        if (style.italic) return this.fonts.italic;
        return this.fonts.regular;
    }

    private measure(text: string, style: Style): number {
        const safe = sanitizeText(style.transform === 'uppercase' ? text.toUpperCase() : style.transform === 'lowercase' ? text.toLowerCase() : text);
        if (!safe) return 0;
        return this.fontFor(style).widthOfTextAtSize(safe, style.fontSize);
    }

    private drawText(text: string, x: number, top: number, style: Style): void {
        const value = sanitizeText(style.transform === 'uppercase' ? text.toUpperCase() : style.transform === 'lowercase' ? text.toLowerCase() : text);
        if (!value.trim()) return;
        const page = this.page;
        const y = A4_HEIGHT - (top + style.fontSize);
        this.schedule(3, () => page.drawText(value, {
            x, y, size: style.fontSize, font: this.fontFor(style), color: style.color,
        }));
    }

    private drawRect(x: number, top: number, width: number, height: number, style: Style): void {
        if (width <= 0 || height <= 0) return;
        const page = this.page;
        const y = A4_HEIGHT - top - height;
        if (style.bg) {
            const fill = style.bg;
            this.schedule(0, () => page.drawRectangle({ x, y, width, height, color: fill }));
        }
        const sides: Array<[BorderSide | undefined, number, number, number, number]> = [
            [style.borderTop, x, A4_HEIGHT - top, width, style.borderTop?.width || 0],
            [style.borderBottom, x, y, width, style.borderBottom?.width || 0],
            [style.borderLeft, x, y, style.borderLeft?.width || 0, height],
            [style.borderRight, x + width, y, style.borderRight?.width || 0, height],
        ];
        for (const [border, bx, by, bw, bh] of sides) {
            if (!border) continue;
            const { color } = border;
            const lineWidth = border.width;
            if (bw > 0 && bh === 0) {
                this.schedule(1, () => page.drawLine({ start: { x: bx, y: by }, end: { x: bx + bw, y: by }, thickness: lineWidth, color }));
            } else if (bh > 0 && bw === 0) {
                this.schedule(1, () => page.drawLine({ start: { x: bx, y: by }, end: { x: bx, y: by + bh }, thickness: lineWidth, color }));
            }
        }
    }

    private drawRule(x1: number, top: number, x2: number, color: RGB, width: number): void {
        const page = this.page;
        const y = A4_HEIGHT - top;
        this.schedule(1, () => page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: width, color }));
    }

    private compute(el: DomNode, parent: Style, width: number): Style {
        const style = inheritedFrom(parent);
        for (const rule of this.rules) {
            if (rule.parts.some(parts => matchesSelector(el, parts))) applyDecls(style, rule.decls);
        }
        if (el.attrs.style) applyDecls(style, parseCss(`x{${el.attrs.style}}`)[0]?.decls || {});
        if (el.tag === 'b' || el.tag === 'strong' || /^h[1-6]$/.test(el.tag)) style.bold = true;
        if (el.tag === 'i' || el.tag === 'em') style.italic = true;
        if (/^h[1-6]$/.test(el.tag)) {
            const sizes: Record<string, number> = { h1: 24, h2: 18, h3: 14, h4: 12, h5: 11, h6: 10 };
            if (!el.attrs.style?.includes('font-size')) style.fontSize = (sizes[el.tag] || 12) * PX;
            style.marginTop = Math.max(style.marginTop, 8);
            style.marginBottom = Math.max(style.marginBottom, 5);
        }
        // For flex children, an explicit width or a flex-grow hint is meaningful.
        if (width > 0) {
            if (style.widthPercent !== undefined) { style.width = width * style.widthPercent / 100; style.widthPercent = undefined; }
            const attrWidth = el.attrs.width;
            if (attrWidth && style.width === undefined) {
                const l = parseLength(attrWidth, style.fontSize);
                if (l.percent !== undefined) style.width = width * l.percent / 100;
                else if (l.value !== undefined) style.width = l.value;
            }
        }
        return style;
    }

    private isInline(el: DomNode, style: Style): boolean {
        if (el.tag === '#text') return true;
        if (el.tag === 'br' || el.tag === 'img') return true;
        if (style.display.startsWith('inline')) return true;
        return INLINE_TAGS.has(el.tag) && !BLOCK_TAGS.has(el.tag);
    }

    render(root: DomNode): void {
        let body = root;
        const findBody = (n: DomNode): DomNode | undefined => {
            if (n.tag === 'body') return n;
            for (const child of n.children) { const found = findBody(child); if (found) return found; }
            return undefined;
        };
        body = findBody(root) || root;
        const style = inheritedFrom(baseStyle());
        if (body.attrs.style) applyDecls(style, parseCss(`x{${body.attrs.style}}`)[0]?.decls || {});
        const x = this.margin.left;
        const width = A4_WIDTH - this.margin.left - this.margin.right;
        this.renderChildren(body, style, x, width);
    }

    private renderChildren(parent: DomNode, style: Style, x: number, width: number): void {
        let inline: DomNode[] = [];
        const flush = () => {
            if (!inline.length) return;
            this.renderInline(inline, style, x, width);
            inline = [];
        };
        for (const child of parent.children) {
            const cs = this.compute(child, style, width);
            if (cs.display === 'none') continue;
            if (this.isInline(child, cs)) { inline.push(child); continue; }
            flush();
            this.renderBlock(child, cs, x, width);
        }
        flush();
    }

    private renderBlock(el: DomNode, style: Style, x: number, width: number): void {
        if (style.display === 'none') return;
        this.cursorY += style.marginTop;
        const boxX = x + style.marginLeft;
        const boxW = Math.max(10, width - style.marginLeft - style.marginRight);
        const innerX = boxX + style.paddingLeft;
        const innerW = Math.max(10, boxW - style.paddingLeft - style.paddingRight);
        const startY = this.cursorY;

        if (el.tag === 'hr') {
            this.ensureSpace(4);
            this.drawRule(boxX, this.cursorY + 2, boxX + boxW, style.borderTop?.color || rgb(0.85, 0.85, 0.85), 0.8);
            this.cursorY += 6;
        } else if (el.tag === 'li') {
            const bulletStyle: Style = { ...style, bold: false };
            this.drawText('-', boxX, this.cursorY + style.fontSize, bulletStyle);
            this.renderChildren(el, style, boxX + 12, boxW - 12);
        } else if (el.tag === 'table') {
            this.renderTable(el, style, boxX, boxW);
        } else if (style.flex || style.display === 'flex' || style.display === 'grid') {
            this.renderFlex(el, style, innerX, innerW);
        } else {
            this.renderChildren(el, style, innerX, innerW);
        }

        const endY = this.cursorY;
        this.drawRect(boxX, startY, boxW, endY - startY, style);
        this.cursorY += style.marginBottom;
    }

    private renderFlex(el: DomNode, style: Style, x: number, width: number): void {
        const children = el.children
            .map(child => ({ child, cs: this.compute(child, style, width) }))
            .filter(({ cs }) => cs.display !== 'none');
        if (!children.length) return;
        const gap = Math.min(style.gap, width * 0.1);
        const usable = width - gap * (children.length - 1);
        const fixed = children.reduce((sum, { cs }) => sum + (cs.flex ? 0 : cs.width || 0), 0);
        const flexible = children.filter(({ cs }) => cs.flex).length;
        const remaining = Math.max(0, usable - fixed);
        const flexWidth = flexible ? remaining / flexible : 0;

        const baseY = this.cursorY;
        let maxEnd = baseY;
        let cursorX = x;
        for (const { child, cs } of children) {
            const childWidth = Math.max(10, cs.flex ? flexWidth : cs.width || usable / children.length);
            this.cursorY = baseY;
            // A flex child participates in row layout; inline children still wrap.
            if (this.isInline(child, cs)) this.renderInline([child], cs, cursorX, childWidth);
            else this.renderBlock(child, cs, cursorX, childWidth);
            maxEnd = Math.max(maxEnd, this.cursorY);
            cursorX += childWidth + gap;
        }
        this.cursorY = maxEnd;
    }

    private collectRuns(nodes: DomNode[], style: Style, width: number): Run[] {
        const runs: Run[] = [];
        const walk = (items: DomNode[], current: Style) => {
            for (const item of items) {
                const cs = this.compute(item, current, width);
                if (cs.display === 'none') continue;
                if (item.tag === '#text') {
                    runs.push({ text: item.text, style: cs });
                } else if (item.tag === 'br') {
                    runs.push({ text: '', style: cs, br: true });
                } else if (item.tag === 'img') {
                    runs.push({ text: '', style: cs, image: item });
                } else if (this.isInline(item, cs)) {
                    walk(item.children, cs);
                } else {
                    // Block nested in inline context: treat as a paragraph break.
                    runs.push({ text: '', style: cs, br: true });
                    walk(item.children, cs);
                    runs.push({ text: '', style: cs, br: true });
                }
            }
        };
        walk(nodes, style);
        return runs;
    }

    private buildLines(runs: Run[], width: number, x = 0): Token[][] {
        const lines: Token[][] = [];
        let current: Token[] = [];
        let currentWidth = 0;
        const flush = () => {
            while (current.length && !current[current.length - 1].text.trim()) current.pop();
            if (current.length) lines.push(current);
            current = [];
            currentWidth = 0;
        };
        for (const run of runs) {
            if (run.br) { flush(); continue; }
            if (run.image) { flush(); this.renderImage(run.image, run.style, x, width, true); continue; }
            const raw = run.style.transform === 'uppercase' ? run.text.toUpperCase()
                : run.style.transform === 'lowercase' ? run.text.toLowerCase() : run.text;
            const parts = raw.match(/\s+|[^\s]+/g) || [];
            for (const part of parts) {
                if (/^\s+$/.test(part)) {
                    if (current.length && part.includes('\n')) flush();
                    else if (current.length && !current[current.length - 1].text.trim()) {
                        current.push({ text: ' ', style: run.style });
                        currentWidth += this.measure(' ', run.style);
                    }
                    continue;
                }
                let token = part;
                let tokenWidth = this.measure(token, run.style);
                if (currentWidth + tokenWidth > width && current.length) flush();
                if (tokenWidth > width) {
                    // Break an over-long word character by character.
                    let chunk = '';
                    for (const ch of token) {
                        const cw = this.measure(ch, run.style);
                        if (chunk && currentWidth + cw > width) {
                            flush();
                            chunk = '';
                            currentWidth = 0;
                        }
                        chunk += ch;
                        currentWidth += cw;
                    }
                    token = '';
                    tokenWidth = 0;
                }
                if (token) {
                    current.push({ text: token, style: run.style });
                    currentWidth += tokenWidth;
                }
            }
        }
        flush();
        return lines;
    }

    private drawLines(lines: Token[][], x: number, width: number, align: Style['align']): number {
        let consumed = 0;
        for (const line of lines) {
            if (!line.length) continue;
            const fontSize = Math.max(...line.map(t => t.style.fontSize));
            const lineHeight = Math.max(...line.map(t => t.style.fontSize * t.style.lineHeight));
            this.ensureSpace(lineHeight);
            const total = line.reduce((sum, t) => sum + this.measure(t.text, t.style), 0);
            let startX = x;
            if (align === 'center') startX = x + Math.max(0, width - total) / 2;
            else if (align === 'right') startX = x + Math.max(0, width - total);
            for (const token of line) {
                this.drawText(token.text, startX, this.cursorY + fontSize, token.style);
                startX += this.measure(token.text, token.style);
            }
            this.cursorY += lineHeight;
            consumed += lineHeight;
        }
        return consumed;
    }

    private renderInline(nodes: DomNode[], style: Style, x: number, width: number): void {
        if (style.display === 'none') return;
        this.cursorY += style.marginTop;
        const contentWidth = Math.max(10, width - style.paddingLeft - style.paddingRight);
        const runs = this.collectRuns(nodes, style, contentWidth);
        const lines = this.buildLines(runs, contentWidth, x + style.paddingLeft);
        const startY = this.cursorY;
        this.drawLines(lines, x + style.paddingLeft, Math.max(10, width - style.paddingLeft - style.paddingRight), style.align);
        this.drawRect(x, startY, width, this.cursorY - startY, style);
        this.cursorY += style.marginBottom;
    }

    private renderImage(el: DomNode, style: Style, x: number, width: number, inline: boolean): void {
        const src = el.attrs.src || '';
        const match = src.match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i);
        if (!match) return;
        const isPng = match[1].toLowerCase() === 'png';
        let bytes: Buffer;
        try {
            bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
        } catch {
            return;
        }
        if (!bytes.length) return;
        const dims = imageDimensions(bytes, isPng);
        if (!dims || dims.width < 1 || dims.height < 1) return;
        const maxH = style.maxHeight ?? (style.fontSize * 4);
        const maxW = style.maxWidth ?? width;
        let imgW = dims.width * PX;
        let imgH = dims.height * PX;
        if (style.width && style.width > 0 && imgW > 0) {
            imgH *= style.width / imgW;
            imgW = style.width;
        }
        const scale = Math.min(1, maxW / Math.max(imgW, 1), maxH / Math.max(imgH, 1));
        imgW *= scale;
        imgH *= scale;
        this.ensureSpace(imgH);
        let drawX = x;
        if (style.align === 'center') drawX = x + Math.max(0, width - imgW) / 2;
        else if (style.align === 'right') drawX = x + Math.max(0, width - imgW);
        this.pendingImages.push({ page: this.page, bytes, isPng, x: drawX, y: A4_HEIGHT - this.cursorY - imgH, width: imgW, height: imgH });
        this.cursorY += imgH + (inline ? 0 : style.marginBottom);
    }

    private renderTable(el: DomNode, style: Style, x: number, width: number): void {
        const tableWidth = Math.max(20, style.width && style.width > 0 ? Math.min(style.width, width) : width);
        const startY = this.cursorY;

        const rows = collectRows(el);
        if (!rows.length) { this.cursorY += style.marginBottom; return; }
        const colCount = Math.max(...rows.map(r => r.cells.length));
        const specs: Array<{ value?: number; percent?: number }> = Array.from({ length: colCount }, () => ({}));
        for (const row of rows) {
            row.cells.forEach((cell, i) => {
                const cs = this.compute(cell, style, tableWidth);
                if (cs.widthPercent !== undefined) specs[i] = { percent: cs.widthPercent };
                else if (cs.width && specs[i].percent === undefined) specs[i] = { value: cs.width };
            });
        }
        const colWidths = specs.map(spec => spec.percent !== undefined ? tableWidth * spec.percent / 100 : spec.value);
        const assigned = colWidths.reduce<number>((sum, w) => sum + (w || 0), 0);
        const autoCount = colWidths.filter(w => w === undefined).length || 1;
        const autoWidth = Math.max(15, (tableWidth - assigned) / autoCount);
        const rawWidths = colWidths.map(w => w ?? autoWidth);
        const total = rawWidths.reduce((a, b) => a + b, 0) || 1;
        const factor = tableWidth / total;
        const widths = rawWidths.map(w => w * factor);

        const headerStyle = findHeaderStyle(el, style, tableWidth);
        const layouts: RowLayout[] = rows.map(row => {
            const cells: CellLayout[] = row.cells.map((cell, i) => {
                const cellWidth = widths[i] || tableWidth / colCount;
                const cs = this.compute(cell, style, cellWidth);
                if (row.header) {
                    cs.bold = true;
                    cs.color = rgb(1, 1, 1);
                    cs.bg = headerStyle.bg || cs.bg || rgb(0.96, 0.96, 0.96);
                }
                const contentWidth = Math.max(8, cellWidth - cs.paddingLeft - cs.paddingRight);
                const lines = this.buildLines(this.collectRuns(cell.children, cs, contentWidth), contentWidth);
                const textHeight = lines.reduce((sum, line) => sum + Math.max(...line.map(t => t.style.fontSize * t.style.lineHeight)), 0);
                const height = Math.max(textHeight + cs.paddingTop + cs.paddingBottom, cs.fontSize * 1.5);
                return { node: cell, style: cs, lines, width: cellWidth, height, header: row.header };
            });
            return { cells, height: Math.max(...cells.map(c => c.height), 10) };
        });

        const bottom = A4_HEIGHT - this.margin.bottom;
        for (const row of layouts) {
            if (this.cursorY + row.height > bottom && this.cursorY > this.pageTops[this.pageTops.length - 1] + 1) {
                this.newPage();
                const header = layouts.find(l => l.cells.some(c => c.header));
                if (header && row.height > 0 && header !== row) this.drawRow(header, x, tableWidth);
            }
            this.drawRow(row, x, tableWidth);
            this.cursorY += row.height;
        }
        this.drawRect(x, startY, tableWidth, this.cursorY - startY, style);
        this.cursorY += style.marginBottom;
    }

    private drawRow(row: RowLayout, x: number, tableWidth: number): void {
        let cellX = x;
        for (const cell of row.cells) {
            const top = this.cursorY;
            this.drawRect(cellX, top, cell.width, row.height, cell.style);
            const saved = this.cursorY;
            const savedNoBreak = this.noBreak;
            this.noBreak = true;
            this.cursorY = top + cell.style.paddingTop;
            this.drawLines(cell.lines, cellX + cell.style.paddingLeft, cell.width - cell.style.paddingLeft - cell.style.paddingRight, cell.style.align);
            this.noBreak = savedNoBreak;
            this.cursorY = saved;
            cellX += cell.width;
        }
        // Over-draw column separators only when a cell explicitly asks for a border.
        if (cellX > x + tableWidth + 1) {
            this.drawRule(x, this.cursorY + row.height + 0.5, x + tableWidth, rgb(0.85, 0.85, 0.85), 0.5);
        }
    }

    async finish(): Promise<Buffer> {
        if (!this.pages.length) this.newPage();
        for (const image of this.pendingImages) {
            try {
                const embedded = image.isPng ? await this.doc.embedPng(image.bytes) : await this.doc.embedJpg(image.bytes);
                image.page.drawImage(embedded, {
                    x: image.x, y: image.y, width: image.width, height: image.height,
                });
            } catch {
                // Unusable image data is skipped; the rest of the document still renders.
            }
        }
        for (const page of this.pages) {
            const ops = this.ops.get(page) || [];
            ops.sort((a, b) => a.layer - b.layer);
            for (const op of ops) {
                try { op.fn(); } catch { /* never fail the whole document on one draw op */ }
            }
        }
        return Buffer.from(await this.doc.save());
    }
}

// pdf-lib's embedPng/embedJpg are async instance methods; keep them out of the
// synchronous draw path.
function awaitEmbedPng(doc: PDFDocument, bytes: Buffer) { return doc.embedPng(bytes); }
function awaitEmbedJpg(doc: PDFDocument, bytes: Buffer) { return doc.embedJpg(bytes); }

function collectRows(table: DomNode): Array<{ cells: DomNode[]; header: boolean }> {
    const rows: Array<{ cells: DomNode[]; header: boolean }> = [];
    const visit = (n: DomNode, inHeader: boolean) => {
        for (const child of n.children) {
            if (child.tag === 'thead') visit(child, true);
            else if (child.tag === 'tbody' || child.tag === 'tfoot') visit(child, inHeader);
            else if (child.tag === 'tr') {
                const cells = child.children.filter(c => c.tag === 'td' || c.tag === 'th');
                if (cells.length) rows.push({ cells, header: inHeader || cells.some(c => c.tag === 'th') });
            } else if (child.tag !== 'table') visit(child, inHeader);
        }
    };
    visit(table, false);
    return rows;
}

function findHeaderStyle(table: DomNode, tableStyle: Style, width: number): Style {
    const findThead = (n: DomNode): DomNode | undefined => {
        if (n.tag === 'thead') return n;
        for (const child of n.children) { const found = findThead(child); if (found) return found; }
        return undefined;
    };
    const thead = findThead(table);
    const style = inheritedFrom(tableStyle);
    if (thead) applyDecls(style, {});
    // Re-run CSS matching with a temporary renderer-equivalent context.
    return style.bg ? style : { ...style, bg: parseColor('#e2e8f0') };
}

async function plainTextToPdf(text: string): Promise<Buffer> {
    const clean = sanitizeText(text.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    const doc = new PDFDocumentStub();
    return doc.build(clean || 'Document');
}

/** Last-resort PDF writer that never needs fonts from disk or a layout engine. */
class PDFDocumentStub {
    async build(text: string): Promise<Buffer> {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
        const words = text.split(' ');
        let line = '';
        let y = A4_HEIGHT - 40;
        for (const word of words) {
            const candidate = line ? `${line} ${word}` : word;
            if (font.widthOfTextAtSize(candidate, 10) > A4_WIDTH - 80 && line) {
                if (y < 40) { page.drawText(line, { x: 40, y, size: 10, font }); }
                line = word;
                y -= 14;
                if (y < 40) break;
            } else line = candidate;
        }
        if (line && y >= 40) page.drawText(line, { x: 40, y, size: 10, font });
        return Buffer.from(await doc.save());
    }
}

/** Convert an HTML string produced by PDFService into a PDF, entirely in-process. */
export async function htmlToPdf(html: string): Promise<Buffer> {
    try {
        const dom = parseHtml(String(html || ''));
        let css = '';
        const collectCss = (n: DomNode) => {
            if (n.tag === 'style') css += `${n.text}\n`;
            for (const child of n.children) collectCss(child);
        };
        collectCss(dom);
        const renderer = new HtmlPdfRenderer(css);
        await renderer.init();
        renderer.render(dom);
        const buffer = await renderer.finish();
        if (!buffer.length) throw new Error('Empty PDF');
        return buffer;
    } catch (error) {
        console.error('[html-pdf] rendering failed, using plain-text fallback:', (error as Error)?.message);
        return plainTextToPdf(html);
    }
}
