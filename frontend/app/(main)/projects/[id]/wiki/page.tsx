'use client';

import { useState, useEffect } from 'react';
import { BookOpen, Edit3, Save, Pin, Clock, Plus, Trash2, AlertTriangle, X } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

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
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 max-w-6xl mx-auto h-[600px]">
            {/* Sidebar List */}
            <div className="ent-card p-0 flex flex-col border-r border-gray-100 h-full">
                <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                    <h3 className="text-xs font-black text-gray-900 uppercase tracking-widest">Pages</h3>
                    <button onClick={handleNewNote} className="p-1 hover:bg-gray-200 rounded text-gray-600">
                        <Plus size={14} />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto">
                    {notes.length === 0 && (
                        <p className="p-4 text-[10px] text-gray-400 italic">No pages yet.</p>
                    )}
                    {notes.map(note => (
                        <div
                            key={note.id}
                            onClick={() => handleSelectNote(note)}
                            className={`p-3 border-b border-gray-50 cursor-pointer hover:bg-gray-50 transition-colors ${activeNote?.id === note.id ? 'bg-primary-50 border-l-2 border-l-primary-600' : ''}`}
                        >
                            <h4 className={`text-xs font-bold ${activeNote?.id === note.id ? 'text-primary-700' : 'text-gray-900'} truncate`}>{note.title}</h4>
                            <div className="flex items-center gap-2 mt-1">
                                <span className="text-[9px] text-gray-400">{formatDate(note.updatedAt)}</span>
                                {note.isPinned && <Pin size={10} className="text-amber-500" />}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Editor Area */}
            <div className="md:col-span-3 h-full flex flex-col">
                <div className="flex justify-between items-center mb-4">
                    <div>
                        {activeNote ? (
                            <div className="flex items-center gap-2 text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                                <Clock size={12} /> Last edited {formatDateTime(activeNote.updatedAt)} by {activeNote.creator?.firstName}
                            </div>
                        ) : (
                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Drafting New Page...</span>
                        )}
                    </div>

                    <div className="flex gap-3">
                        {activeNote && (
                            <button
                                onClick={() => setIsDeleteDialogOpen(true)}
                                className="ent-button-danger flex items-center gap-2"
                            >
                                <Trash2 size={14} /> Delete
                            </button>
                        )}
                        <button
                            onClick={handleSave}
                            disabled={saving}
                            className="btn-primary flex items-center gap-2"
                        >
                            {saving ? <LoadingSpinner size="sm" /> : <Save size={14} />}
                            Save Changes
                        </button>
                    </div>
                </div>

                <div className="ent-card p-0 flex-1 flex flex-col overflow-hidden">
                    {/* Toolbar */}
                    <div className="bg-gray-50 border-b border-gray-100 p-2 flex gap-2">
                        <button className="p-2 hover:bg-gray-200 rounded text-gray-600"><strong className="font-serif">B</strong></button>
                        <button className="p-2 hover:bg-gray-200 rounded text-gray-600"><em className="font-serif">I</em></button>
                        <button className="p-2 hover:bg-gray-200 rounded text-gray-600"><span className="underline">U</span></button>
                        <div className="w-px h-6 bg-gray-300 mx-2"></div>
                        <input
                            type="text"
                            className="bg-transparent text-sm font-black text-gray-900 placeholder-gray-300 focus:outline-none flex-1"
                            placeholder="PAGE TITLE"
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
            {isDeleteDialogOpen && (
                <div className="fixed inset-0 z-[100] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
                    <div className="bg-white rounded-xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95">
                        <div className="p-6">
                            <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center mb-4">
                                <AlertTriangle className="text-red-600" size={24} />
                            </div>
                            <h3 className="text-lg font-black text-slate-900 mb-2">Delete Wiki Page?</h3>
                            <p className="text-slate-500 text-sm mb-6">
                                Are you sure you want to delete <strong className="text-slate-700">{activeNote?.title}</strong>? This action cannot be undone.
                            </p>
                            <div className="flex gap-3 justify-end">
                                <button
                                    onClick={() => setIsDeleteDialogOpen(false)}
                                    className="px-4 py-2 font-bold text-sm text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleDelete}
                                    className="px-4 py-2 font-bold text-sm text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors flex items-center gap-2"
                                >
                                    <Trash2 size={16} /> Yes, Delete Page
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
