'use client';

import React, { useState } from 'react';
import { Dialog } from './Dialog';
import { Button } from './Button';
import { useTheme } from '@/context/ThemeContext';

interface QuickAddModalProps {
    isOpen: boolean;
    onClose: () => void;
    onAdd: (name: string) => Promise<void>;
    title: string;
    label: string;
    placeholder?: string;
}

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
    isOpen,
    onClose,
    onAdd,
    title,
    label,
    placeholder
}) => {
    const [name, setName] = useState('');
    const [loading, setLoading] = useState(false);
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;

        setLoading(true);
        try {
            await onAdd(name.trim());
            setName('');
            onClose();
        } catch (error) {
            console.error('Add failed', error);
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title={title} maxWidth="sm">
            <form onSubmit={handleSubmit} className="space-y-5">
                <div className="space-y-1.5">
                    <label className="ent-label">
                        {label}
                    </label>
                    <input
                        autoFocus
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={placeholder}
                        className={`ent-input h-10 ${isGlass ? 'glass-input' : ''}`}
                    />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={onClose}
                        disabled={loading}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        variant="primary"
                        disabled={loading || !name.trim()}
                        isLoading={loading}
                    >
                        Add Entry
                    </Button>
                </div>
            </form>
        </Dialog>
    );
};
