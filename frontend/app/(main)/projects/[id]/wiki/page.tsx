'use client';

import { useState, useEffect } from 'react';
import { BookOpen, Edit3, Save, Pin, Clock, Plus, Trash2, AlertTriangle, X } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Dialog } from '@/components/ui/Dialog';

import dynamic from 'next/dynamic';
import { formatDate, formatDateTime } from '@/lib/format';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

export default function ProjectWiki({ params }: { params: { id: string } }) {
    const toast = useToast();
    const [notes, setNotes] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [activeNote, setActiveNote] = useState<any | null>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [members, setMembers] = useState<any[]>([]);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

    // Editor State
    const [title, setTitle] = useState('');
    const [content, setContent] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        fetchNotes();
        fetchMembers();
    }, [params.id]);

    const fetchMembers = async () => {
        try {
            const res = await api.get(`/projects/${params.id}`);
            if (res.data.members) {
                setMembers(res.data.members.map((m: any) => ({
                    id: m.employee.id,
                    name: `${m.employee.firstName} ${m.employee.lastName}`
                })));
            }
        } catch (error) {
            console.error('Failed to fetch members');
        }
    };

    const fetchNotes = async () => {
        try {
            const res = await api.get(`/projects/${params.id}/notes`);
            setNotes(res.data);
            if (res.data.length > 0 && !activeNote) {
                setActiveNote(res.data[0]);
                setTitle(res.data[0].title);
                setContent(res.data[0].content);
            }
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const handleNewNote = () => {
        setActiveNote(null);
        setTitle('New Untitled Page');
        setContent('');
        setIsEditing(true);
    };

    const handleSelectNote = (note: any) => {
        setActiveNote(note);
        setTitle(note.title);
        setContent(note.content);
        setIsEditing(false);
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            if (activeNote) {
                // Update
                await api.put(`/projects/notes/${activeNote.id}`, { title, content }); // Fixed route
            } else {
                // Create
                await api.post(`/projects/${params.id}/notes`, { title, content });
            }
            toast.success('Wiki saved');
            await fetchNotes();
            setIsEditing(false);
        } catch (error: any) {
            toast.error('Failed to save');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!activeNote) return;
        try {
            await api.delete(`/projects/notes/${activeNote.id}`);
            toast.success('Wiki page deleted');
            setIsDeleteDialogOpen(false);
            setActiveNote(null);
            setTitle('');
            setContent('');
            fetchNotes();
        } catch (error) {
            toast.error('Failed to delete page');
        }
    };

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;

    return (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-5 max-w-6xl mx-auto min-h-[580px] pb-12">
            {/* Sidebar List */}
            <div className="ent-card p-0 flex flex-col h-full overflow-hidden">
                <div className="px-4 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center bg-slate-50/70">
                    <h3 className="text-sm font-semibold text-slate-900">Pages</h3>
                    <button
                        type="button"
                        onClick={handleNewNote}
                        aria-label="New wiki page"
                        title="New wiki page"
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-slate-200/70 text-slate-600 hover:text-slate-900 transition-colors"
                    >
                        <Plus size={15} aria-hidden="true" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-slate-900/[0.05]">
                    {notes.length === 0 && (
                        <p className="p-5 text-xs text-slate-400 text-center">No pages yet.</p>
                    )}
                    {notes.map(note => (
                        <div
                            key={note.id}
                            onClick={() => handleSelectNote(note)}
                            className={`p-3.5 cursor-pointer hover:bg-white/70 transition-colors ${activeNote?.id === note.id ? 'bg-slate-900/[0.04] border-l-2 border-l-[#111827]' : ''}`}
                        >
                            <h4 className={`text-xs font-semibold ${activeNote?.id === note.id ? 'text-slate-900' : 'text-slate-700'} truncate`}>{note.title}</h4>
                            <div className="flex items-center gap-2 mt-1">
                                <span className="text-[11px] text-slate-400 tabular-nums">{formatDate(note.updatedAt)}</span>
                                {note.isPinned && <Pin size={10} className="text-amber-500" aria-hidden="true" />}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Editor Area */}
            <div className="md:col-span-3 h-full flex flex-col">
                <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
                    <div>
                        {activeNote ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500">
                                <Clock size={13} aria-hidden="true" /> Last edited {formatDateTime(activeNote.updatedAt)} by {activeNote.creator?.firstName}
                            </div>
                        ) : (
                            <span className="text-xs text-slate-500">Drafting new page…</span>
                        )}
                    </div>

                    <div className="flex items-center gap-2.5">
                        {activeNote && (
                            <button
                                type="button"
                                onClick={() => setIsDeleteDialogOpen(true)}
                                className="ent-button-danger gap-1.5 whitespace-nowrap"
                            >
                                <Trash2 size={14} aria-hidden="true" /> Delete
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={saving}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            {saving ? <LoadingSpinner size="sm" /> : <Save size={14} aria-hidden="true" />}
                            Save changes
                        </button>
                    </div>
                </div>

                <div className="ent-card p-0 flex-1 flex flex-col overflow-hidden">
                    {/* Toolbar */}
                    <div className="bg-white/60 border-b border-slate-900/[0.06] px-3 py-2 flex items-center gap-1.5">
                        <button type="button" className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-slate-200/70 text-slate-600"><strong className="font-serif text-xs">B</strong></button>
                        <button type="button" className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-slate-200/70 text-slate-600"><em className="font-serif text-xs">I</em></button>
                        <button type="button" className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-slate-200/70 text-slate-600"><span className="underline text-xs">U</span></button>
                        <div className="w-px h-5 bg-slate-200 mx-1.5" aria-hidden="true" />
                        <input
                            type="text"
                            className="bg-transparent text-sm font-semibold text-slate-900 placeholder-slate-400 focus:outline-none flex-1 min-w-0"
                            placeholder="Page title"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                        />
                    </div>

                    <RichTextEditor
                        value={content}
                        onChange={setContent}
                        className="flex-1 overflow-y-auto"
                        placeholder="Start typing documentation here..."
                    />
                </div>
            </div>

            {/* Delete Confirmation Modal */}
            <Dialog
                isOpen={isDeleteDialogOpen}
                onClose={() => setIsDeleteDialogOpen(false)}
                title="Delete wiki page?"
                maxWidth="md"
            >
                <div className="w-11 h-11 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mb-4">
                    <AlertTriangle size={20} aria-hidden="true" />
                </div>
                <p className="text-slate-600 text-xs leading-relaxed mb-6">
                    Are you sure you want to delete <strong className="text-slate-900">{activeNote?.title}</strong>? This action cannot be undone.
                </p>
                <div className="flex gap-2.5 justify-end">
                    <button
                        type="button"
                        onClick={() => setIsDeleteDialogOpen(false)}
                        className="btn-secondary"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={handleDelete}
                        className="ent-button-danger gap-1.5 whitespace-nowrap"
                    >
                        <Trash2 size={14} aria-hidden="true" /> Delete page
                    </button>
                </div>
            </Dialog>
        </div>
    )
}
