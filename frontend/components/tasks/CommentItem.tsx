'use client';

import React, { useState } from 'react';
import { Reply, Trash2, Lock, Check, X } from 'lucide-react';
import DOMPurify from 'dompurify';
import { formatDate, formatDateTime } from '@/lib/format';
import { rewriteHrefForSurface } from '@/lib/portal-links';

// Comment bodies are rich text (Lexical) rendered as HTML. Only safe formatting
// tags are kept; scripts, event handlers, iframes, and javascript: URLs are stripped.
const COMMENT_ALLOWED_TAGS = [
    'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'sub', 'sup',
    'a', 'ul', 'ol', 'li', 'span', 'code', 'pre', 'blockquote', 'h1', 'h2', 'h3',
];
const COMMENT_ALLOWED_ATTR = ['href', 'target', 'rel', 'class', 'data-id'];

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

/**
 * Sanitise comment HTML before `dangerouslySetInnerHTML`.
 * Enforces safe link attributes (`noopener noreferrer`) without global DOMPurify
 * hooks and rewrites same-app share links for the active surface (`staff` | `portal`).
 */
export const sanitizeCommentHtml = (html: string, surface: 'staff' | 'portal' = 'staff'): string => {
    if (!html) return '';
    if (typeof window === 'undefined') return escapeHtml(html.replace(/<[^>]*>/g, ''));
    const clean = DOMPurify.sanitize(html, {
        ALLOWED_TAGS: COMMENT_ALLOWED_TAGS,
        ALLOWED_ATTR: COMMENT_ALLOWED_ATTR,
    });
    if (!clean.includes('<a')) return clean;
    const template = document.createElement('template');
    template.innerHTML = clean;
    template.content.querySelectorAll('a').forEach((anchor) => {
        const href = anchor.getAttribute('href');
        if (href) {
            const rewritten = rewriteHrefForSurface(href, surface);
            if (rewritten !== href) {
                anchor.setAttribute('href', rewritten);
            }
        }
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
    });
    return template.innerHTML;
};

interface CommentItemProps {
    comment: any;
    onReply: (comment: any) => void;
    onDelete?: (commentId: string) => void;
    currentUserId?: string;
    isReply?: boolean;
    surface?: 'staff' | 'portal';
}

function getInitials(name: string) {
    return name.split(/\s+/).filter(Boolean).map(w => w[0]).join('').substring(0, 2).toUpperCase() || '?';
}

function getAvatarColor(name: string) {
    const colors = [
        'bg-[#111827] text-white',
        'bg-[#e8f2ff] text-[#1d4ed8]',
        'bg-[#e6f7ee] text-[#15803d]',
        'bg-[#f1ebff] text-[#6d28d9]',
        'bg-[#fff2e5] text-[#c2410c]',
        'bg-[#fdecec] text-[#be123c]',
    ];
    const index = name.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % colors.length;
    return colors[index];
}

function timeAgo(date: string) {
    const now = new Date();
    const then = new Date(date);
    const seconds = Math.floor((now.getTime() - then.getTime()) / 1000);
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return formatDate(then, { month: 'short', day: 'numeric' });
}

export default function CommentItem({
    comment,
    onReply,
    onDelete,
    currentUserId,
    isReply = false,
    surface = 'staff',
}: CommentItemProps) {
    const [confirmDelete, setConfirmDelete] = useState(false);
    const isPortal = surface === 'portal';

    // Guest user: comment starts with [Name] prefix from Teams
    const isGuestComment = !comment.user && !comment.client && !comment.clientMember && comment.content?.startsWith('[');
    const guestName = isGuestComment
        ? comment.content.match(/^\[([^\]]+)\]/)?.[1] || 'Unknown'
        : null;

    const authorName = comment.user
        ? `${comment.user.firstName} ${comment.user.lastName}`.trim()
        : comment.client ? `${comment.client.name}`
        : comment.clientMember ? `${comment.clientMember.name}`
        : guestName ? guestName
        : 'System';

    const isClient = !!comment.clientId || !!comment.clientMemberId || !!comment.clientMember;
    const isOwner = String(comment.userId) === String(currentUserId);
    const canDelete = Boolean(onDelete && (isOwner || !comment.user));
    const avatarClass = getAvatarColor(authorName);
    const fullTime = comment.createdAt ? formatDateTime(comment.createdAt) : '';

    const handleDelete = () => {
        if (confirmDelete) {
            onDelete?.(comment.id);
        } else {
            setConfirmDelete(true);
            setTimeout(() => setConfirmDelete(false), 5000);
        }
    };

    return (
        <div className="group">
            <div className={`flex gap-3 rounded-xl border px-4 py-3.5 transition-colors ${
                comment.isInternal
                    ? 'bg-slate-50/80 border-slate-200/70'
                    : isClient
                        ? 'bg-[#fff2e5]/65 border-[#fed7aa]/60'
                        : 'bg-white/85 border-slate-200/70'
            }`}>
                {/* Avatar */}
                <div className={`${isReply ? 'w-6 h-6 text-[9px]' : 'w-7 h-7 text-[10px]'} rounded-full flex items-center justify-center font-semibold shrink-0 mt-0.5 ${avatarClass}`}>
                    {getInitials(authorName)}
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0">
                    {/* Header */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
                        <span className="text-[13px] font-semibold text-slate-900">{authorName}</span>
                        {comment.createdAt && (
                            <time dateTime={comment.createdAt} title={fullTime} className="text-[11px] text-slate-400">
                                {timeAgo(comment.createdAt)}
                            </time>
                        )}
                        {isClient && (
                            <span className={isPortal ? 'ent-badge ent-badge-neutral' : 'ent-badge ent-badge-warning'}>
                                {isPortal
                                    ? (comment.clientMember && !comment.clientId ? 'Your Team' : 'Account Owner')
                                    : (comment.clientMember && !comment.clientId ? 'Client Team' : 'Client')}
                            </span>
                        )}
                        {!isPortal && (
                            comment.isInternal ? (
                                <span className="ent-badge ent-badge-neutral inline-flex items-center gap-1">
                                    <Lock size={9} aria-hidden="true" /> Internal
                                </span>
                            ) : !isClient && (
                                <span className="ent-badge ent-badge-success">
                                    Visible to client
                                </span>
                            )
                        )}
                        {isPortal && !isClient && (
                            <span className="ent-badge ent-badge-info">
                                Project Team
                            </span>
                        )}
                    </div>

                    {/* Body */}
                    <div
                        className="text-[13px] text-slate-700 leading-relaxed break-words [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:border-l-2 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:italic [&_blockquote]:text-slate-600 [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[12px] [&_code]:font-mono [&_a]:text-primary-600 [&_a]:underline [&_.mention]:bg-primary-50 [&_.mention]:text-primary-700 [&_.mention]:font-medium [&_.mention]:px-1 [&_.mention]:rounded"
                        dangerouslySetInnerHTML={{
                            __html: sanitizeCommentHtml(
                                isGuestComment ? comment.content.replace(/^\[[^\]]+\]\s*/, '') : comment.content,
                                surface
                            ),
                        }}
                    />

                    {/* Actions (always subtly visible so touch/mobile users can reply & delete) */}
                    <div className="flex items-center gap-3 mt-2 pt-1.5 border-t border-slate-200/50">
                        <button
                            type="button"
                            onClick={() => onReply(comment)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-primary-700 transition-colors"
                        >
                            <Reply size={11} aria-hidden="true" /> Reply
                        </button>
                        {canDelete && (
                            confirmDelete ? (
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={handleDelete}
                                        className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:text-rose-700 font-semibold"
                                    >
                                        <Check size={11} aria-hidden="true" /> Confirm delete
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setConfirmDelete(false)}
                                        aria-label="Cancel delete"
                                        className="inline-flex items-center gap-0.5 text-[11px] text-slate-500 hover:text-slate-700"
                                    >
                                        <X size={11} aria-hidden="true" /> Cancel
                                    </button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={handleDelete}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-rose-600 transition-colors"
                                >
                                    <Trash2 size={11} aria-hidden="true" /> Delete
                                </button>
                            )
                        )}
                    </div>
                </div>
            </div>

            {/* Replies (single clean indent) */}
            {comment.replies && comment.replies.length > 0 && (
                <div className="ml-5 border-l-2 border-slate-200 pl-3.5 mt-2 space-y-2">
                    {comment.replies.map((reply: any) => (
                        <CommentItem
                            key={reply.id}
                            comment={reply}
                            onReply={onReply}
                            onDelete={onDelete}
                            currentUserId={currentUserId}
                            isReply={true}
                            surface={surface}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
