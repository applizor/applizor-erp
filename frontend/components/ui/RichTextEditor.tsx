'use client';

import React, { useRef, useState, useEffect, useCallback, useMemo, forwardRef, useImperativeHandle } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin';
import { TablePlugin } from '@lexical/react/LexicalTablePlugin';
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { $generateHtmlFromNodes, $generateNodesFromDOM } from '@lexical/html';
import { $getRoot, $insertNodes, $getSelection, SELECTION_CHANGE_COMMAND, FORMAT_TEXT_COMMAND, COMMAND_PRIORITY_CRITICAL, COMMAND_PRIORITY_LOW, UNDO_COMMAND, REDO_COMMAND, FORMAT_ELEMENT_COMMAND, $createParagraphNode, $createTextNode, $isTextNode, LexicalNode, $isRangeSelection, KEY_DOWN_COMMAND, COMMAND_PRIORITY_HIGH, TextNode, $applyNodeReplacement, type DOMConversionMap, type DOMExportOutput, type EditorConfig, type NodeKey } from 'lexical';
import { HeadingNode, QuoteNode, $createHeadingNode, $createQuoteNode } from '@lexical/rich-text';
import { TableNode, TableCellNode, TableRowNode } from '@lexical/table';
import { ListItemNode, ListNode, INSERT_UNORDERED_LIST_COMMAND, INSERT_ORDERED_LIST_COMMAND } from '@lexical/list';
import { LinkNode, AutoLinkNode, TOGGLE_LINK_COMMAND } from '@lexical/link';
import { AutoLinkPlugin } from '@lexical/react/LexicalAutoLinkPlugin';

const URL_REGEX = /((https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|www\.[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9]+\.[^\s]{2,}|www\.[a-zA-Z0-9]+\.[^\s]{2,}))/gi;
const EMAIL_REGEX = /(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))/gi;

const MATCHERS = [
  (text: string) => {
    const match = URL_REGEX.exec(text);
    if (match === null) {
      return null;
    }
    const fullMatch = match[0];
    return {
      index: match.index,
      length: fullMatch.length,
      text: fullMatch,
      url: fullMatch.startsWith('http') ? fullMatch : `https://${fullMatch}`,
    };
  },
  (text: string) => {
    const match = EMAIL_REGEX.exec(text);
    if (match === null) {
      return null;
    }
    const fullMatch = match[0];
    return {
      index: match.index,
      length: fullMatch.length,
      text: fullMatch,
      url: `mailto:${fullMatch}`,
    };
  },
];
import { TRANSFORMERS, $convertFromMarkdownString } from '@lexical/markdown';
import { CodeNode, CodeHighlightNode } from '@lexical/code';
import { ImageNode } from './Editor/ImageNode';
import { ImagePlugin } from './Editor/EditorPlugins';
import {
    Bold, Italic, Underline as UnderlineIcon,
    List as ListIcon, ListOrdered, Link as LinkIcon,
    Table as TableIcon, Undo, Redo, MessageSquare,
    AlignLeft, AlignCenter, AlignRight, Heading1, Heading2, Quote, Subscript, Superscript,
    ChevronDown, Type, Palette, Highlighter, Code, Strikethrough
} from 'lucide-react';
import { $patchStyleText } from '@lexical/selection';
import { useTheme } from '@/context/ThemeContext';

// --- THEME & NODES ---
const theme = {
    paragraph: 'mb-2 leading-relaxed text-[13.5px]',
    quote: 'border-l-4 border-[#111827] pl-4 italic text-[#475569] my-4 bg-slate-50/80 py-2 pr-3 rounded-r-xl',
    heading: {
        h1: 'text-2xl font-semibold text-[#0f172a] mb-4 mt-6 first:mt-0',
        h2: 'text-xl font-semibold text-[#0f172a] mb-3 mt-5',
        h3: 'text-lg font-semibold text-[#1e293b] mb-2 mt-4',
    },
    list: {
        nested: {
            listitem: 'list-none',
        },
        ol: 'list-decimal ml-5 mb-4 space-y-1',
        ul: 'list-disc ml-5 mb-4 space-y-1',
        listitem: 'pl-1',
    },
    link: 'text-[#111827] underline cursor-pointer hover:text-[#334155]',
    text: {
        bold: 'font-semibold text-[#0f172a]',
        italic: 'italic',
        underline: 'underline decoration-slate-300 underline-offset-4',
        strikethrough: 'line-through text-slate-400',
        subscript: 'sub',
        superscript: 'super',
        code: 'font-mono bg-slate-100/80 px-1.5 py-0.5 rounded-md text-xs text-[#334155] border border-slate-900/[0.08]',
    },
};

const EDITOR_NODES = [
    HeadingNode,
    ListNode,
    ListItemNode,
    QuoteNode,
    TableNode,
    TableCellNode,
    TableRowNode,
    LinkNode,
    AutoLinkNode,
    CodeNode,
    CodeHighlightNode,
    ImageNode,
];

// --- MENTIONS ---
// Backend mention contract (notification.service.ts): the saved HTML must contain
// class="mention" data-id="<userId>". The node below renders exactly that on export.

export interface MentionUser {
    id: string;
    name: string;
    /** Optional label shown in the picker (e.g. 'staff' | 'client'). */
    type?: string;
}

const MENTION_TRIGGER_REGEX = /(?:^|[\s(])@([^\s@]*)$/;

class MentionNode extends TextNode {
    __mentionId: string;

    constructor(text: string = '', mentionId: string = '', key?: NodeKey) {
        super(text, key);
        this.__mentionId = mentionId;
    }

    static getType(): string {
        return 'mention';
    }

    static clone(node: MentionNode): MentionNode {
        return new MentionNode(node.__text, node.__mentionId, node.__key);
    }

    // Lexical JSON round-trip: constructor ke required args hone par ye zaroori hai
    // (warna editor load par "MentionNode ... must implement a static importJSON" throw hota hai).
    static importJSON(serializedNode: any): MentionNode {
        return $createMentionNode(serializedNode.text || '', serializedNode.mentionId || '');
    }

    exportJSON(): any {
        return { ...super.exportJSON(), mentionId: this.__mentionId };
    }

    getMentionId(): string {
        return this.__mentionId;
    }

    createDOM(config: EditorConfig): HTMLElement {
        const dom = super.createDOM(config);
        dom.setAttribute('data-id', this.__mentionId);
        dom.classList.add('mention');
        return dom;
    }

    updateDOM(prevNode: this, dom: HTMLElement, config: EditorConfig): boolean {
        if (prevNode.getMentionId() !== this.getMentionId()) return true;
        return super.updateDOM(prevNode, dom, config);
    }

    exportDOM(): DOMExportOutput {
        const element = document.createElement('span');
        // Attribute order matters for the backend regex: class first, then data-id.
        element.setAttribute('class', 'mention');
        element.setAttribute('data-id', this.__mentionId);
        element.textContent = this.getTextContent();
        return { element };
    }

    static importDOM(): DOMConversionMap | null {
        return {
            span: (domNode: HTMLElement) => {
                const mentionId = domNode.getAttribute('data-id');
                if (!mentionId || !domNode.classList.contains('mention')) return null;
                return {
                    conversion: () => ({
                        node: $createMentionNode(domNode.textContent || '', mentionId),
                    }),
                    priority: 2,
                };
            },
        };
    }

    isTextEntity(): true {
        return true;
    }
}

function $createMentionNode(text: string, mentionId: string): MentionNode {
    return $applyNodeReplacement(new MentionNode(text, mentionId).setMode('token'));
}

const filterMentionUsers = (users: MentionUser[], query: string): MentionUser[] => {
    const q = query.toLowerCase();
    return users.filter((user) => user.name.toLowerCase().includes(q)).slice(0, 8);
};

interface MentionsPluginProps {
    users: MentionUser[];
    containerRef: React.RefObject<HTMLDivElement>;
}

function MentionsPlugin({ users, containerRef }: MentionsPluginProps) {
    const [editor] = useLexicalComposerContext();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [picker, setPicker] = useState({ open: false, query: '', index: 0, top: 0, left: 0 });
    const pickerRef = useRef(picker);
    pickerRef.current = picker;

    const closePicker = useCallback(() => {
        setPicker((prev) => (prev.open ? { ...prev, open: false } : prev));
    }, []);

    const filteredUsers = useMemo(
        () => filterMentionUsers(users, picker.query),
        [users, picker.query]
    );

    // Track the caret: when the text before it ends with `@query`, open the picker
    // at the caret. Closes as soon as the trigger no longer matches.
    useEffect(() => {
        return editor.registerUpdateListener(({ editorState }) => {
            editorState.read(() => {
                const selection = $getSelection();
                if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
                    closePicker();
                    return;
                }
                const anchor = selection.anchor;
                const node = anchor.getNode();
                if (!$isTextNode(node)) {
                    closePicker();
                    return;
                }
                const beforeCaret = node.getTextContent().slice(0, anchor.offset);
                const match = MENTION_TRIGGER_REGEX.exec(beforeCaret);
                if (!match || filterMentionUsers(users, match[1] ?? '').length === 0) {
                    closePicker();
                    return;
                }
                const query = match[1] ?? '';
                const position = getPickerPosition(containerRef.current);
                setPicker((prev) => {
                    const matches = filterMentionUsers(users, query);
                    return {
                        open: true,
                        query,
                        index: prev.open && prev.query === query ? Math.min(prev.index, matches.length - 1) : 0,
                        top: position?.top ?? prev.top,
                        left: position?.left ?? prev.left,
                    };
                });
            });
        });
    }, [editor, users, containerRef, closePicker]);

    const insertMention = useCallback((mentionUser: MentionUser) => {
        editor.update(() => {
            const selection = $getSelection();
            if (!$isRangeSelection(selection)) return;
            const anchor = selection.anchor;
            const node = anchor.getNode();
            if (!$isTextNode(node)) return;

            const text = node.getTextContent();
            const offset = anchor.offset;
            const atIndex = text.slice(0, offset).lastIndexOf('@');
            if (atIndex < 0) return;

            const textAfter = text.slice(offset);
            node.setTextContent(text.slice(0, atIndex));
            if (textAfter) {
                node.insertAfter($createTextNode(textAfter));
            }
            const mention = $createMentionNode(`@${mentionUser.name}`, mentionUser.id);
            node.insertAfter(mention);
            const space = $createTextNode(' ');
            mention.insertAfter(space);
            space.select(1, 1);
        });
        closePicker();
    }, [editor, closePicker]);

    // Arrow keys / Enter / Escape while the picker is open (captured before
    // the editor's own key handling so Enter picks a user instead of a newline).
    useEffect(() => {
        return editor.registerCommand<KeyboardEvent>(
            KEY_DOWN_COMMAND,
            (event) => {
                const state = pickerRef.current;
                if (!state.open) return false;
                const matches = filterMentionUsers(users, state.query);
                if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setPicker((prev) => ({ ...prev, index: matches.length ? (prev.index + 1) % matches.length : 0 }));
                    return true;
                }
                if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setPicker((prev) => ({ ...prev, index: matches.length ? (prev.index - 1 + matches.length) % matches.length : 0 }));
                    return true;
                }
                if (event.key === 'Enter' || event.key === 'Tab') {
                    const selected = matches[Math.min(state.index, matches.length - 1)];
                    if (!selected) return false;
                    event.preventDefault();
                    insertMention(selected);
                    return true;
                }
                if (event.key === 'Escape') {
                    event.preventDefault();
                    closePicker();
                    return true;
                }
                return false;
            },
            COMMAND_PRIORITY_HIGH
        );
    }, [editor, users, insertMention, closePicker]);

    if (!picker.open || filteredUsers.length === 0) return null;

    return (
        <div
            role="listbox"
            aria-label="Mention a user"
            className={`absolute z-50 w-64 max-h-56 overflow-y-auto rounded-xl border py-1.5 shadow-[var(--shadow-overlay)]${isGlass ? ' glass-overlay' : ' bg-white/[0.97] border-white'}`}
            style={{ top: picker.top, left: picker.left }}
        >
            {filteredUsers.map((mentionUser, index) => {
                const initials = mentionUser.name
                    .split(' ')
                    .map((part) => part[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase();
                const isActive = index === picker.index;
                return (
                    <div
                        key={mentionUser.id}
                        role="option"
                        aria-selected={isActive}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => insertMention(mentionUser)}
                        onMouseEnter={() => setPicker((prev) => ({ ...prev, index }))}
                        className={`mx-1.5 flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl cursor-pointer text-xs transition-colors ${isActive
                            ? isGlass
                                ? 'bg-[color:var(--glass-accent-soft)] text-[color:var(--glass-accent)]'
                                : 'bg-[#f1f5f9] text-[#0f172a]'
                            : isGlass
                                ? 'text-[color:var(--glass-text)] hover:bg-[color:var(--glass-accent-soft)]'
                                : 'text-[#334155] hover:bg-[#f8fafc]'
                            }`}
                    >
                        <span className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[10px] font-semibold ${isGlass ? 'bg-[color:var(--glass-input-bg)]' : 'bg-[#111827] text-white'}`}>
                            {initials}
                        </span>
                        <span className="flex-1 min-w-0 truncate font-medium">{mentionUser.name}</span>
                        {mentionUser.type && (
                            <span className={`text-[10.5px] font-medium shrink-0 ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-[#64748b]'}`}>
                                {mentionUser.type}
                            </span>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

/** Viewport caret rect → coordinates relative to the editor body container. */
function getPickerPosition(container: HTMLElement | null): { top: number; left: number } | null {
    if (!container) return null;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(true);
    const caretRect = range.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    if (!caretRect || (!caretRect.top && !caretRect.left && !caretRect.height)) return null;
    return {
        top: caretRect.bottom - containerRect.top + 6,
        left: Math.max(8, Math.min(caretRect.left - containerRect.left, containerRect.width - 264)),
    };
}

// --- TOOLBAR COMPONENT ---
const Toolbar = ({ onPost, compact = false, showPostButton = true }: { onPost?: () => void; compact?: boolean; showPostButton?: boolean }) => {
    const [editor] = useLexicalComposerContext();
    const [activeFormats, setActiveFormats] = useState<string[]>([]);
    const [fontSizeOpen, setFontSizeOpen] = useState(false);
    const [textColorOpen, setTextColorOpen] = useState(false);
    const [bgColorOpen, setBgColorOpen] = useState(false);
    const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
    const [linkUrl, setLinkUrl] = useState('');

    const handleLinkClick = () => {
        if (!linkPopoverOpen) {
            editor.getEditorState().read(() => {
                const selection = $getSelection();
                if (selection) {
                    const text = selection.getTextContent();
                    setLinkUrl(text.startsWith('http') || text.includes('.') ? text : 'https://');
                }
            });
        }
        setLinkPopoverOpen(!linkPopoverOpen);
        setFontSizeOpen(false);
        setTextColorOpen(false);
        setBgColorOpen(false);
    };

    const applyLink = () => {
        if (linkUrl) {
            editor.dispatchCommand(TOGGLE_LINK_COMMAND, linkUrl);
        }
        setLinkPopoverOpen(false);
    };

    const fontSizes = ['12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px', '36px', '48px'];
    const textColors = [
        '#000000', '#475569', '#ef4444', '#f97316',
        '#eab308', '#22c55e', '#3b82f6', '#a855f7'
    ];
    const bgColors = [
        'transparent', '#f1f5f9', '#fee2e2', '#ffedd5',
        '#fef9c3', '#dcfce7', '#dbeafe', '#f3e8ff'
    ];

    const applyStyle = (styles: Record<string, string>) => {
        editor.update(() => {
            const selection = $getSelection();
            if (selection) {
                $patchStyleText(selection, styles);
            }
        });
        setFontSizeOpen(false);
        setTextColorOpen(false);
        setBgColorOpen(false);
    };

    const updateToolbar = useCallback(() => {
        const selection = $getSelection();
        if (selection) {
            // Update active state logic here if needed
        }
    }, [editor]);

    useEffect(() => {
        return editor.registerCommand(
            SELECTION_CHANGE_COMMAND,
            () => {
                updateToolbar();
                return false;
            },
            COMMAND_PRIORITY_CRITICAL
        );
    }, [editor, updateToolbar]);

    const format = (cmd: any, value?: any) => editor.dispatchCommand(cmd, value);

    const ToolbarBtn = ({ onClick, icon: Icon, title, active = false }: any) => (
        <button
            type="button"
            onMouseDown={e => e.preventDefault()}
            onClick={onClick}
            title={title}
            className={`p-1.5 rounded-full transition-colors ${active ? 'bg-[#111827] text-white' : 'text-[#64748b] hover:bg-slate-100 hover:text-[#0f172a]'}`}
        >
            <Icon size={14} strokeWidth={2} />
        </button>
    );

    const Divider = () => <div className="w-px h-4 bg-slate-900/[0.08] mx-1" />;

    return (
        <div className={`flex flex-wrap items-center gap-0.5 ${compact ? 'px-2.5 py-1.5 bg-slate-50/75' : 'p-2.5 bg-white/90'} border-b border-slate-900/[0.07] sticky top-0 z-10`}>
            <div className="flex items-center gap-0.5">
                <ToolbarBtn onClick={() => format(FORMAT_TEXT_COMMAND, 'bold')} icon={Bold} title="Bold (Ctrl+B)" />
                <ToolbarBtn onClick={() => format(FORMAT_TEXT_COMMAND, 'italic')} icon={Italic} title="Italic (Ctrl+I)" />
                <ToolbarBtn onClick={() => format(FORMAT_TEXT_COMMAND, 'underline')} icon={UnderlineIcon} title="Underline (Ctrl+U)" />
                {compact ? (
                    <>
                        <ToolbarBtn onClick={() => format(FORMAT_TEXT_COMMAND, 'strikethrough')} icon={Strikethrough} title="Strikethrough" />
                        <ToolbarBtn onClick={() => format(FORMAT_TEXT_COMMAND, 'code')} icon={Code} title="Inline code" />
                    </>
                ) : (
                    <>
                        <ToolbarBtn onClick={() => format(FORMAT_TEXT_COMMAND, 'subscript')} icon={Subscript} title="Subscript" />
                        <ToolbarBtn onClick={() => format(FORMAT_TEXT_COMMAND, 'superscript')} icon={Superscript} title="Superscript" />
                    </>
                )}
            </div>

            <Divider />

            <div className="flex items-center gap-0.5">
                {compact ? (
                    <>
                        <ToolbarBtn onClick={() => format(INSERT_UNORDERED_LIST_COMMAND, undefined)} icon={ListIcon} title="Bullet list" />
                        <ToolbarBtn onClick={() => format(INSERT_ORDERED_LIST_COMMAND, undefined)} icon={ListOrdered} title="Numbered list" />
                        <ToolbarBtn onClick={() => editor.update(() => { const selection = $getSelection(); if (selection) $insertNodes([$createQuoteNode()]); })} icon={Quote} title="Quote" />
                    </>
                ) : (
                    <>
                        <ToolbarBtn onClick={() => editor.update(() => { const selection = $getSelection(); if (selection) $insertNodes([$createHeadingNode('h1')]) })} icon={Heading1} title="Heading 1" />
                        <ToolbarBtn onClick={() => editor.update(() => { const selection = $getSelection(); if (selection) $insertNodes([$createHeadingNode('h2')]) })} icon={Heading2} title="Heading 2" />
                        <ToolbarBtn onClick={() => editor.update(() => { const selection = $getSelection(); if (selection) $insertNodes([$createQuoteNode()]) })} icon={Quote} title="Quote" />
                    </>
                )}
            </div>

            {!compact && (
            <>
            <Divider />

            <div className="flex items-center gap-0.5 relative">
                {/* Font Size Selector */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() => { setFontSizeOpen(!fontSizeOpen); setTextColorOpen(false); setBgColorOpen(false); }}
                        className="p-1.5 rounded-full transition-colors text-[#64748b] hover:bg-slate-100 hover:text-[#0f172a] flex items-center gap-1"
                        title="Font Size"
                    >
                        <Type size={14} />
                        <ChevronDown size={10} />
                    </button>
                    {fontSizeOpen && (
                        <>
                            <div className="fixed inset-0 z-40" onClick={() => setFontSizeOpen(false)} />
                            <div className="absolute left-0 mt-1.5 bg-white/[0.97] border border-white rounded-xl shadow-[var(--shadow-overlay)] z-50 py-1.5 w-24 max-h-48 overflow-y-auto">
                                {fontSizes.map(size => (
                                    <button
                                        key={size}
                                        type="button"
                                        onClick={() => applyStyle({ 'font-size': size })}
                                        className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-slate-100 font-medium text-[#334155]"
                                    >
                                        {size}
                                    </button>
                                ))}
                            </div>
                        </>
                    )}
                </div>

                {/* Text Color Selector */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() => { setTextColorOpen(!textColorOpen); setFontSizeOpen(false); setBgColorOpen(false); }}
                        className="p-1.5 rounded-full transition-colors text-[#64748b] hover:bg-slate-100 hover:text-[#0f172a] flex items-center gap-1"
                        title="Text Color"
                    >
                        <Palette size={14} />
                        <ChevronDown size={10} />
                    </button>
                    {textColorOpen && (
                        <>
                            <div className="fixed inset-0 z-40" onClick={() => setTextColorOpen(false)} />
                            <div className="absolute left-0 mt-1.5 bg-white/[0.97] border border-white rounded-xl shadow-[var(--shadow-overlay)] z-50 p-2.5 w-32 grid grid-cols-4 gap-1.5">
                                {textColors.map(color => (
                                    <button
                                        key={color}
                                        type="button"
                                        onClick={() => applyStyle({ 'color': color })}
                                        className="w-6 h-6 rounded-full border border-slate-900/[0.12] shadow-sm cursor-pointer"
                                        style={{ backgroundColor: color }}
                                        title={color}
                                    />
                                ))}
                            </div>
                        </>
                    )}
                </div>

                {/* Highlight/Bg Color Selector */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() => { setBgColorOpen(!bgColorOpen); setFontSizeOpen(false); setTextColorOpen(false); }}
                        className="p-1.5 rounded-full transition-colors text-[#64748b] hover:bg-slate-100 hover:text-[#0f172a] flex items-center gap-1"
                        title="Highlight Color"
                    >
                        <Highlighter size={14} />
                        <ChevronDown size={10} />
                    </button>
                    {bgColorOpen && (
                        <>
                            <div className="fixed inset-0 z-40" onClick={() => setBgColorOpen(false)} />
                            <div className="absolute left-0 mt-1.5 bg-white/[0.97] border border-white rounded-xl shadow-[var(--shadow-overlay)] z-50 p-2.5 w-32 grid grid-cols-4 gap-1.5">
                                {bgColors.map(color => (
                                    <button
                                        key={color}
                                        type="button"
                                        onClick={() => applyStyle({ 'background-color': color })}
                                        className="w-6 h-6 rounded-full border border-slate-900/[0.12] shadow-sm cursor-pointer relative"
                                        style={{ backgroundColor: color }}
                                        title={color === 'transparent' ? 'No Highlight' : color}
                                    >
                                        {color === 'transparent' && (
                                            <div className="absolute inset-0 flex items-center justify-center text-[10px] font-semibold text-[#64748b]">×</div>
                                        )}
                                    </button>
                                ))}
                            </div>
                        </>
                    )}
                </div>
            </div>

            <Divider />

            <div className="flex items-center gap-0.5">
                <ToolbarBtn onClick={() => format(FORMAT_ELEMENT_COMMAND, 'left')} icon={AlignLeft} title="Align Left" />
                <ToolbarBtn onClick={() => format(FORMAT_ELEMENT_COMMAND, 'center')} icon={AlignCenter} title="Align Center" />
                <ToolbarBtn onClick={() => format(FORMAT_ELEMENT_COMMAND, 'right')} icon={AlignRight} title="Align Right" />
            </div>
            </>
            )}

            <Divider />

            <div className="flex items-center gap-0.5 relative">
                <div className="relative">
                    <ToolbarBtn onClick={handleLinkClick} icon={LinkIcon} title="Insert Link" active={linkPopoverOpen} />
                    {linkPopoverOpen && (
                        <>
                            <div className="fixed inset-0 z-40" onClick={() => setLinkPopoverOpen(false)} />
                            <div className="absolute right-0 sm:left-0 mt-1.5 p-2 bg-white/[0.97] border border-white rounded-xl shadow-[var(--shadow-overlay)] z-50 flex items-center gap-1.5 w-64">
                                <input
                                    type="text"
                                    value={linkUrl}
                                    onChange={(e) => setLinkUrl(e.target.value)}
                                    placeholder="Enter URL..."
                                    className="ent-input !py-1.5 !px-3 !text-[12px] flex-1"
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            applyLink();
                                        }
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={applyLink}
                                    className="btn-primary !px-3 !py-1.5 !text-[11px] shrink-0"
                                >
                                    Apply
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>

            <Divider />

            <div className="flex items-center gap-0.5">
                <ToolbarBtn onClick={() => editor.dispatchCommand(UNDO_COMMAND, undefined)} icon={Undo} title="Undo (Ctrl+Z)" />
                <ToolbarBtn onClick={() => editor.dispatchCommand(REDO_COMMAND, undefined)} icon={Redo} title="Redo (Ctrl+Y)" />
            </div>

            <div className="flex-1" />

            {onPost && showPostButton && (
                <button
                    type="button"
                    onClick={onPost}
                    className="btn-primary h-7 px-3 text-[11.5px] gap-1.5 ml-2"
                >
                    <MessageSquare size={12} fill="white" /> Post
                </button>
            )}
        </div>
    );
};

// --- MAIN EXTERNAL COMPONENT ---
interface RichTextEditorProps {
    value: string;
    onChange: (value: string) => void;
    onPost?: () => void;
    placeholder?: string;
    className?: string;
    /**
     * Alternate ref delivery for consumers that can't forward `ref`
     * (e.g. a `next/dynamic` lazy boundary swallows it). Receives the same
     * imperative API (insertContent / getHTML). Additive — plain `ref` unchanged.
     */
    apiRef?: React.Ref<any>;
    /**
     * Optional `@` mention candidates (staff users / client team members).
     * Omitted or empty → the editor behaves exactly as before, no picker.
     */
    mentionUsers?: MentionUser[];
    /** Simplified toolbar for comments/replies (no headings/color/align clutter). */
    compact?: boolean;
    /** Hide the toolbar Post button when the parent renders its own submit footer. */
    showPostButton?: boolean;
}

const RichTextEditor = forwardRef(({ value, onChange, onPost, placeholder, className, apiRef, mentionUsers, compact = false, showPostButton = true }: RichTextEditorProps, ref) => {
    const editorBodyRef = useRef<HTMLDivElement>(null);
    const initialConfig = {
        namespace: 'ApplizorEditor',
        theme,
        // MentionNode lives below EDITOR_NODES in this file; spread it in here at
        // render time (module is fully evaluated by now) so existing mention HTML
        // round-trips even when no picker users are passed.
        nodes: [...EDITOR_NODES, MentionNode],
        onError: (error: Error) => console.error(error),
        html: {
            import: {
                span: (domNode: HTMLElement) => {
                    return {
                        conversion: (domNode: HTMLElement) => {
                            const style = domNode.getAttribute('style');
                            return {
                                forChild: (lexicalNode: LexicalNode) => {
                                    if ($isTextNode(lexicalNode) && style) {
                                        lexicalNode.setStyle(style);
                                    }
                                    return lexicalNode;
                                },
                                node: null,
                            };
                        },
                        priority: 1 as const,
                    };
                },
            },
        },
    };

    return (
        <LexicalComposer initialConfig={initialConfig}>
            <div className={`flex flex-col border border-slate-900/[0.09] rounded-xl bg-white/85 overflow-hidden shadow-[var(--shadow-sm)] hover:border-slate-900/[0.16] focus-within:border-[#111827] focus-within:ring-[3px] focus-within:ring-slate-900/[0.08] transition-[border-color,box-shadow,background-color] group/editor h-full ${className}`}>
                <Toolbar onPost={onPost} compact={compact} showPostButton={showPostButton} />
                <div ref={editorBodyRef} className="relative flex-1 overflow-hidden flex flex-col">
                    <RichTextPlugin
                        contentEditable={
                            <div className="flex-1 overflow-y-auto no-scrollbar scroll-smooth h-full relative">
                                <ContentEditable className={`outline-none ${compact ? 'min-h-[84px] px-3.5 py-2.5 text-[13px]' : 'min-h-[150px] p-5'} text-[#0f172a] font-normal prose prose-slate max-w-none`} />
                            </div>
                        }
                        placeholder={<div className={`absolute ${compact ? 'top-2.5 left-3.5 text-[13px]' : 'top-5 left-5 text-[13.5px]'} text-[#94a3b8] pointer-events-none select-none`}>{placeholder || 'Start typing...'}</div>}
                        ErrorBoundary={LexicalErrorBoundary}
                    />
                    <HistoryPlugin />
                    <ListPlugin />
                    <LinkPlugin />
                    <TablePlugin />
                    <MarkdownShortcutPlugin transformers={TRANSFORMERS} />

                    <ContentSyncPlugin html={value} onChange={onChange} />
                    <ImagePlugin />
                    <AutoLinkPlugin matchers={MATCHERS} />
                    <EditorRefBridge ref={ref} apiRef={apiRef} />
                    {onPost && <SubmitShortcutPlugin onPost={onPost} />}
                    {mentionUsers && mentionUsers.length > 0 && (
                        <MentionsPlugin users={mentionUsers} containerRef={editorBodyRef} />
                    )}
                </div>

                {onPost && showPostButton && (
                    <div className="px-3.5 py-2 bg-slate-50/75 border-t border-slate-900/[0.06] text-[11px] font-medium text-[#64748b] flex items-center justify-between shrink-0">
                        <span>Markdown supported</span>
                        <span>Ctrl + Enter to post</span>
                    </div>
                )}
            </div>
        </LexicalComposer>
    );
});

// Keyboard shortcut: Ctrl+Enter / Cmd+Enter submits via onPost (yields to mention picker at HIGH).
function SubmitShortcutPlugin({ onPost }: { onPost: () => void }) {
    const [editor] = useLexicalComposerContext();
    const onPostRef = useRef(onPost);
    onPostRef.current = onPost;

    useEffect(() => {
        return editor.registerCommand<KeyboardEvent>(
            KEY_DOWN_COMMAND,
            (event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
                    event.preventDefault();
                    onPostRef.current();
                    return true;
                }
                return false;
            },
            COMMAND_PRIORITY_LOW
        );
    }, [editor]);

    return null;
}

// Consolidated helper for state synchronization
function ContentSyncPlugin({ html, onChange }: { html: string, onChange: (html: string) => void }) {
    const [editor] = useLexicalComposerContext();
    const lastHtmlRef = useRef<string | null>(null);

    // Initial load and external updates
    useEffect(() => {
        // If html prop matches what we last recorded as sent from editor, skip update
        if (html === lastHtmlRef.current) return;

        const rootElement = editor.getRootElement();
        // Check if editor is currently focused
        const isFocused = rootElement === document.activeElement || rootElement?.contains(document.activeElement);

        editor.update(() => {
            const currentHtml = $generateHtmlFromNodes(editor);
            
            // Re-check current editor state before overwriting
            if (html === currentHtml) {
                lastHtmlRef.current = html;
                return;
            }

            // CRITICAL: If focused, we ignore external changes to avoid cursor jumping/reverting.
            // This happens when the parent state (formData) lags behind the editor state.
            // We only allow it if it's the very first load or if the change is explicitly forced (like empty).
            if (isFocused && lastHtmlRef.current !== null && html !== '') {
                return;
            }

            lastHtmlRef.current = html;

            const safeHtml = html || '';
            const trimmed = safeHtml.trim();

            // Handle content update
            if (trimmed && !trimmed.startsWith('<') && !trimmed.includes('</')) {
                // If it's plain text or markdown-like
                $convertFromMarkdownString(safeHtml, TRANSFORMERS);
            } else {
                const parser = new DOMParser();
                const dom = parser.parseFromString(safeHtml, 'text/html');
                const nodes = $generateNodesFromDOM(editor, dom);
                $getRoot().clear().append(...nodes);
            }
        });
    }, [editor, html]);

    return (
        <OnChangePlugin onChange={() => {
            editor.getEditorState().read(() => {
                const htmlString = $generateHtmlFromNodes(editor);
                if (htmlString !== lastHtmlRef.current) {
                    lastHtmlRef.current = htmlString;
                    onChange(htmlString);
                }
            });
        }} />
    );
}

// Helper to expose editor methods via ref
const EditorRefBridge = forwardRef((props: { apiRef?: React.Ref<any> }, ref) => {
    const [editor] = useLexicalComposerContext();

    const api = {
        insertContent: (text: string) => {
            editor.update(() => {
                const selection = $getSelection();
                if (selection) {
                    selection.insertText(text);
                }
            });
        },
        getHTML: () => {
            let html = '';
            editor.getEditorState().read(() => {
                html = $generateHtmlFromNodes(editor);
            });
            return html;
        }
    };

    useImperativeHandle(ref, () => api);
    useImperativeHandle(props.apiRef, () => api);

    return null;
});
EditorRefBridge.displayName = 'EditorRefBridge';

RichTextEditor.displayName = 'RichTextEditor';
export default RichTextEditor;
