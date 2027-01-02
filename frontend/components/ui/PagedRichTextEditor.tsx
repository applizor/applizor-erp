'use client';

import React, { useRef, useState, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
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
import { $getRoot, $insertNodes, $getSelection, COMMAND_PRIORITY_CRITICAL, FORMAT_TEXT_COMMAND, SELECTION_CHANGE_COMMAND, ParagraphNode, TextNode, FORMAT_ELEMENT_COMMAND, $isTextNode, LexicalNode } from 'lexical';
import { HeadingNode, QuoteNode, $createHeadingNode, $createQuoteNode } from '@lexical/rich-text';
import { TableNode, TableCellNode, TableRowNode } from '@lexical/table';
import { ListItemNode, ListNode } from '@lexical/list';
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
import { TRANSFORMERS } from '@lexical/markdown';
import { CodeNode, CodeHighlightNode } from '@lexical/code';
import { ImageNode } from './Editor/ImageNode';
import { ImagePlugin } from './Editor/EditorPlugins';
import { Copy, Bold, Italic, Underline as UnderlineIcon, Undo, Redo, FileText, Layout, ChevronDown, Type, Palette, Highlighter, AlignLeft, AlignCenter, AlignRight, Heading1, Heading2, Quote, Link as LinkIcon } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { $patchStyleText } from '@lexical/selection';

// --- THEME ---
const theme = {
    paragraph: 'mb-0 leading-relaxed min-h-[1em]',
    quote: 'border-l-4 border-slate-200 pl-4 italic text-slate-500 my-2',
    heading: {
        h1: 'text-2xl font-semibold tracking-tight mb-4',
        h2: 'text-xl font-semibold tracking-tight mb-3',
    },
    list: {
        ol: 'list-decimal ml-10 mb-4',
        ul: 'list-disc ml-10 mb-4',
        listitem: 'mb-1',
    },
    link: 'text-primary-600 underline cursor-pointer',
    text: {
        bold: 'font-bold',
        italic: 'italic',
        underline: 'underline',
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
    LinkNode,
    AutoLinkNode,
    CodeNode,
    CodeHighlightNode,
    ImageNode,
];

interface PagedRichTextEditorProps {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    className?: string;
    showLetterhead?: boolean;
    pageOneBg?: string;
    continuationBg?: string;
    readOnly?: boolean;
    marginTop?: number;
    marginBottom?: number;
    marginLeft?: number;
    marginRight?: number;
}

const PagedRichTextEditor = forwardRef(({
    value,
    onChange,
    placeholder,
    className,
    showLetterhead = false,
    pageOneBg,
    continuationBg,
    readOnly = false,
    marginTop = 180,
    marginBottom = 80,
    marginLeft = 40,
    marginRight = 40
}: PagedRichTextEditorProps, ref) => {
    const toast = useToast();

    const initialConfig = {
        namespace: 'ApplizorPagedEditor',
        theme,
        nodes: EDITOR_NODES,
        onError: (error: Error) => console.error(error),
        editable: !readOnly,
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

    const variables = [
        { label: 'Current Date', value: '[CURRENT_DATE]' },
        { label: 'Contract ID', value: '[CONTRACT_ID]' },
        { label: 'Contract Value', value: '[CONTRACT_VALUE]' },
        { label: 'Currency', value: '[CURRENCY]' },
        { label: 'Valid From', value: '[VALID_FROM]' },
        { label: 'Valid Until', value: '[VALID_UNTIL]' },
        { label: 'Client Name', value: '[CLIENT_NAME]' },
        { label: 'Client Company', value: '[CLIENT_COMPANY]' },
        { label: 'Company Name', value: '[COMPANY_NAME]' },
        { label: 'Employee Name', value: '[EMPLOYEE_NAME]' },
        { label: 'Employee Code', value: '[EMPLOYEE_CODE]' },
        { label: 'Employee Email', value: '[EMPLOYEE_EMAIL]' },
        { label: 'Employee Phone', value: '[EMPLOYEE_PHONE]' },
        { label: 'Designation', value: '[DESIGNATION]' },
        { label: 'Department', value: '[DEPARTMENT]' },
        { label: 'Joining Date', value: '[JOINING_DATE]' },
        { label: 'Exit Date', value: '[EXIT_DATE]' },
        { label: 'Date of Birth', value: '[DATE_OF_BIRTH]' },
        { label: 'Gender', value: '[GENDER]' },
        { label: 'Company Logo', value: '[COMPANY_LOGO]' },
        { label: 'Authorized Signatory', value: '[AUTHORIZED_SIGNATORY_SIGNATURE]' }
    ];

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        toast.success(`${text} copied to clipboard`);
    };

    return (
        <LexicalComposer initialConfig={initialConfig}>
            <div className={`flex flex-row h-full ${className} bg-slate-50/60 rounded-xl overflow-hidden border border-slate-900/[0.08]`}>
                {/* Variables Sidebar - Hide in ReadOnly */}
                {!readOnly && (
                    <div className="w-64 bg-white/90 border-r border-slate-900/[0.07] flex flex-col shrink-0 z-10 h-[calc(100vh-100px)] sticky top-0">
                        <div className="p-4 border-b border-slate-900/[0.06] bg-slate-50/75">
                            <h3 className="text-[12px] font-semibold text-[#334155] flex items-center gap-2">
                                <FileText size={14} className="text-[#111827]" /> Template variables
                            </h3>
                        </div>
                        <div className="flex-1 overflow-y-auto p-2 no-scrollbar">
                            <div className="space-y-1">
                                {variables.map((v) => (
                                    <VariableButton key={v.value} v={v} onCopy={copyToClipboard} />
                                ))}
                            </div>
                        </div>
                        <div className="p-3 bg-slate-50/75 border-t border-slate-900/[0.06] text-[11px] font-medium text-[#64748b] text-center">
                            Click to insert variable
                        </div>
                    </div>
                )}

                {/* Editor Area */}
                <div className={`flex-1 p-10 overflow-auto flex flex-col items-center no-scrollbar bg-slate-100/40 ${readOnly ? 'items-center justify-center' : ''}`}>
                    {!readOnly && <Toolbar />}
                    <div className={`a4-page-simulation shadow-[var(--shadow-md)] border border-slate-900/[0.06] relative ${!pageOneBg?.split('?')[0].toLowerCase().endsWith('.pdf') ? (showLetterhead ? 'with-letterhead' : '') : ''}`}>

                        {/* PDF Letterhead Overlay (Page 1) */}
                        {showLetterhead && pageOneBg?.split('?')[0].toLowerCase().endsWith('.pdf') && (
                            <div className="absolute top-0 left-0 w-full h-[297mm] z-0 pointer-events-none overflow-hidden">
                                <object
                                    data={`${pageOneBg}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
                                    type="application/pdf"
                                    className="w-full h-full object-cover"
                                    style={{ pointerEvents: 'none' }}
                                >
                                    <embed src={`${pageOneBg}#toolbar=0&navpanes=0&scrollbar=0`} type="application/pdf" />
                                </object>
                            </div>
                        )}

                        {/* PDF Letterhead Overlay (Continuation - Simplistic global approach for single-page scrolling view) 
                             Note: The current editor simulates A4 by height but renders as one long scroll 
                             unless paginated. If we want true continuation sheet support for PDF, 
                             we'd need repeating backgrounds which PDF doesn't support easily in this view.
                             For now, we stick to Page 1 being the primary visual for PDF letterheads 
                             or repeat it if forced. 
                             
                             However, standard logic is: Use Page 1 PDF for the whole background if single page?
                             Or if we scroll, the PDF stays static? 
                             The CSS implementation 'with-letterhead:before' was absolute top:0.
                             So the PDF overlay matches that behavior (Page 1 only).
                        */}

                        <RichTextPlugin
                            contentEditable={
                                <ContentEditable
                                    className="lexical-content outline-none min-h-[297mm] w-full bg-transparent z-10 relative"
                                    style={{
                                        padding: showLetterhead
                                            ? `${marginTop}px ${marginRight}px ${marginBottom}px ${marginLeft}px`
                                            : '20mm 25mm'
                                    }}
                                />
                            }
                            placeholder={<div className="absolute top-[20mm] left-[25mm] text-slate-300 italic pointer-events-none z-10">{placeholder || 'Start typing your document...'}</div>}
                            ErrorBoundary={LexicalErrorBoundary}
                        />
                        <HistoryPlugin />
                        <ListPlugin />
                        <LinkPlugin />
                        <TablePlugin />
                        <MarkdownShortcutPlugin transformers={TRANSFORMERS} />
                        <InitialContentPlugin html={value} />
                        <LexicalOnChange htmlOnChange={onChange} />
                        <ImagePlugin />
                        <AutoLinkPlugin matchers={MATCHERS} />

                        {/* Bridge for Ref */}
                        <EditorRefBridge ref={ref} />

                        {/* Visual Page Break Markers */}
                        <div className="absolute top-0 left-0 w-full h-full pointer-events-none overflow-hidden z-0">
                            {[1, 2, 3, 4, 5].map(i => (
                                <div
                                    key={i}
                                    className="w-full border-b border-dashed border-slate-100 absolute flex justify-center items-center"
                                    style={{ top: `${i * 297}mm` }}
                                >
                                    <span className="bg-slate-50 text-slate-500 text-[10px] font-medium px-2.5 py-1 rounded-md border border-slate-900/[0.08]">Page {i + 1} Boundary</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            <style jsx global>{`
                .a4-page-simulation {
                    width: 210mm;
                    min-height: 297mm;
                    background: white;
                    margin: 0 auto;
                    position: relative;
                }

                .lexical-content {
                    font-family: 'Inter', system-ui, sans-serif;
                    font-size: 11pt;
                    line-height: 1.6;
                    color: #1a202c;
                }

                /* Letterhead Styles */
                .with-letterhead {
                    background-image: ${continuationBg ? `url('${continuationBg}')` : 'none'};
                    background-size: 100% 297mm;
                    background-repeat: repeat-y;
                    background-position: center top;
                }
                
                .with-letterhead:before {
                    content: "";
                    display: block;
                    position: absolute;
                    top: 0;
                    left: 0;
                    right: 0;
                    height: 297mm;
                    pointer-events: none;
                    background-image: ${pageOneBg ? `url('${pageOneBg}')` : 'none'};
                    background-size: 100% 297mm;
                    background-repeat: no-repeat;
                    z-index: 0;
                }

                .ProseMirror table { border-collapse: collapse; table-layout: fixed; width: 100%; margin: 1em 0; }
                .ProseMirror td, .ProseMirror th { border: 1px solid #e2e8f0; padding: 8px 12px; vertical-align: top; }
            `}</style>
        </LexicalComposer>
    );
});

// --- SUB-COMPONENTS ---

function VariableButton({ v, onCopy }: { v: any, onCopy: any }) {
    const [editor] = useLexicalComposerContext();

    const insertVar = () => {
        editor.update(() => {
            const selection = $getSelection();
            if (selection) {
                selection.insertText(v.value);
            }
        });
    };

    return (
        <div className="flex items-center gap-1 group">
            <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={insertVar}
                className="flex-1 text-left px-3 py-2 text-[12px] font-medium text-[#334155] hover:bg-slate-100/80 hover:text-[#0f172a] rounded-xl transition-colors flex items-center justify-between gap-2 min-w-0"
            >
                <span className="truncate">{v.label}</span>
                <code className="text-[10px] text-[#64748b] bg-slate-100 px-1.5 py-0.5 rounded-[6px] group-hover:bg-white font-mono shrink-0">
                    {v.value}
                </code>
            </button>
            <button
                type="button"
                onClick={() => onCopy(v.value)}
                className="w-7 h-7 flex items-center justify-center text-[#94a3b8] hover:text-[#0f172a] hover:bg-slate-100 rounded-lg transition-colors opacity-80 group-hover:opacity-100 shrink-0"
                title="Copy variable"
            >
                <Copy size={12} />
            </button>
        </div>
    );
}

const Toolbar = () => {
    const [editor] = useLexicalComposerContext();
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

    const format = (cmd: any) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, cmd);
    const align = (cmd: any) => editor.dispatchCommand(FORMAT_ELEMENT_COMMAND, cmd);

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

    return (
        <div className="w-[210mm] flex flex-wrap items-center gap-1 p-2.5 bg-white/[0.95] border border-white rounded-t-xl mb-0 sticky top-0 z-20 shadow-[var(--shadow-sm)]">
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => format('bold')} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Bold"><Bold size={15} strokeWidth={2.2} /></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => format('italic')} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Italic"><Italic size={15} strokeWidth={2.2} /></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => format('underline')} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Underline"><UnderlineIcon size={15} strokeWidth={2.2} /></button>
            
            <div className="w-px h-5 bg-slate-900/[0.08] mx-1" />

            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.update(() => { const selection = $getSelection(); if (selection) $insertNodes([$createHeadingNode('h1')]) })} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Heading 1"><Heading1 size={15} strokeWidth={2.2} /></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.update(() => { const selection = $getSelection(); if (selection) $insertNodes([$createHeadingNode('h2')]) })} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Heading 2"><Heading2 size={15} strokeWidth={2.2} /></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.update(() => { const selection = $getSelection(); if (selection) $insertNodes([$createQuoteNode()]) })} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Quote"><Quote size={15} strokeWidth={2.2} /></button>

            <div className="w-px h-5 bg-slate-900/[0.08] mx-1" />

            <div className="flex items-center relative">
                {/* Font Size Selector */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() => { setFontSizeOpen(!fontSizeOpen); setTextColorOpen(false); setBgColorOpen(false); }}
                        className="p-2 rounded-full transition-colors text-[#475569] hover:bg-slate-100 hover:text-[#0f172a] flex items-center gap-0.5"
                        title="Font Size"
                    >
                        <Type size={15} strokeWidth={2.2} />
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
                        className="p-2 rounded-full transition-colors text-[#475569] hover:bg-slate-100 hover:text-[#0f172a] flex items-center gap-0.5"
                        title="Text Color"
                    >
                        <Palette size={15} strokeWidth={2.2} />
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
                        className="p-2 rounded-full transition-colors text-[#475569] hover:bg-slate-100 hover:text-[#0f172a] flex items-center gap-0.5"
                        title="Highlight Color"
                    >
                        <Highlighter size={15} strokeWidth={2.2} />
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

            <div className="w-px h-5 bg-slate-900/[0.08] mx-1" />

            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => align('left')} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Align Left"><AlignLeft size={15} /></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => align('center')} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Align Center"><AlignCenter size={15} /></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => align('right')} className="p-2 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] transition-colors" title="Align Right"><AlignRight size={15} /></button>

            <div className="w-px h-5 bg-slate-900/[0.08] mx-1" />

            <div className="flex items-center relative">
                <div className="relative">
                    <button
                        type="button"
                        onClick={handleLinkClick}
                        className={`p-2 rounded-lg transition-colors flex items-center ${linkPopoverOpen ? 'bg-[#111827] text-white' : 'text-[#475569] hover:bg-slate-100 hover:text-[#0f172a]'}`}
                        title="Insert Link"
                    >
                        <LinkIcon size={15} />
                    </button>
                    {linkPopoverOpen && (
                        <>
                            <div className="fixed inset-0 z-40" onClick={() => setLinkPopoverOpen(false)} />
                            <div className="absolute left-0 mt-1.5 p-2 bg-white/[0.97] border border-white rounded-xl shadow-[var(--shadow-overlay)] z-50 flex items-center gap-1.5 w-64">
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

            <div className="w-px h-5 bg-slate-900/[0.08] mx-1" />

            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.dispatchCommand(Undo as any, undefined)} className="p-2 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] transition-colors" title="Undo"><Undo size={15} /></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.dispatchCommand(Redo as any, undefined)} className="p-2 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] transition-colors" title="Redo"><Redo size={15} /></button>
        </div>
    );
};

function InitialContentPlugin({ html }: { html: string }) {
    const [editor] = useLexicalComposerContext();
    const isFirstRender = useRef(true);

    useEffect(() => {
        if (isFirstRender.current && html) {
            isFirstRender.current = false;
            editor.update(() => {
                const parser = new DOMParser();
                const dom = parser.parseFromString(html, 'text/html');
                const nodes = $generateNodesFromDOM(editor, dom);
                $getRoot().clear().append(...nodes);
            });
        }
    }, [editor, html]);

    return null;
}

function LexicalOnChange({ htmlOnChange }: { htmlOnChange: (html: string) => void }) {
    const [editor] = useLexicalComposerContext();
    return (
        <OnChangePlugin onChange={() => {
            editor.getEditorState().read(() => {
                const htmlString = $generateHtmlFromNodes(editor);
                htmlOnChange(htmlString);
            });
        }} />
    );
}

// Helper to expose editor methods via ref
const EditorRefBridge = forwardRef((props, ref) => {
    const [editor] = useLexicalComposerContext();

    useImperativeHandle(ref, () => ({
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
    }));

    return null;
});
EditorRefBridge.displayName = 'EditorRefBridge';

PagedRichTextEditor.displayName = 'PagedRichTextEditor';
export default PagedRichTextEditor;
