'use client';

import React from 'react';
import PageHeader from '@/components/ui/PageHeader';
import { useTheme, AppTheme } from '@/context/ThemeContext';
import { Palette, Sun, Droplets, MoonStar, Check } from 'lucide-react';

interface ThemeCard {
    id: AppTheme;
    name: string;
    description: string;
    icon: typeof Sun;
    preview: {
        background: string;
        surface: string;
        surfaceStrong: string;
        border: string;
        text: string;
        muted: string;
        accent: string;
    };
}

const THEME_CARDS: ThemeCard[] = [
    {
        id: 'default',
        name: 'Live',
        description: 'The current Applizor ERP look. Solid surfaces, petrol-blue accents.',
        icon: Sun,
        preview: {
            background: 'linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%)',
            surface: '#ffffff',
            surfaceStrong: '#f8fafc',
            border: '#e2e8f0',
            text: '#0f172a',
            muted: '#94a3b8',
            accent: '#0b4d6e',
        },
    },
    {
        id: 'liquid-glass',
        name: 'Liquid Glass',
        description: 'Translucent frosted surfaces on a soft daylight gradient.',
        icon: Droplets,
        preview: {
            background:
                'radial-gradient(ellipse 80% 60% at 15% 0%, rgba(125,211,252,0.45), transparent 70%), linear-gradient(180deg, #eef4fb 0%, #e2ecf6 100%)',
            surface: 'rgba(255,255,255,0.62)',
            surfaceStrong: 'rgba(255,255,255,0.8)',
            border: 'rgba(255,255,255,0.9)',
            text: '#0f172a',
            muted: '#475569',
            accent: '#0b4d6e',
        },
    },
    {
        id: 'liquid-glass-dark',
        name: 'Liquid Glass Dark',
        description: 'Deep slate glass with light text, built for low-light work.',
        icon: MoonStar,
        preview: {
            background:
                'radial-gradient(ellipse 80% 60% at 15% 0%, rgba(56,189,248,0.22), transparent 70%), linear-gradient(180deg, #0a1224 0%, #050910 100%)',
            surface: 'rgba(10,16,32,0.66)',
            surfaceStrong: 'rgba(10,16,32,0.8)',
            border: 'rgba(148,163,184,0.22)',
            text: '#e6edf7',
            muted: '#9fb0c7',
            accent: '#4cc3f0',
        },
    },
];

function ThemePreview({ preview }: { preview: ThemeCard['preview'] }) {
    return (
        <div
            className="h-28 rounded-xl mb-4 p-3 flex flex-col gap-2 overflow-hidden"
            style={{ background: preview.background, border: `1px solid ${preview.border}` }}
            aria-hidden="true"
        >
            <div className="flex items-center gap-2">
                <span className="h-4 w-4 rounded-md" style={{ background: preview.accent }} />
                <span className="h-2 w-16 rounded-full" style={{ background: preview.muted }} />
                <span
                    className="ml-auto h-4 w-10 rounded-md"
                    style={{ background: preview.surface, border: `1px solid ${preview.border}` }}
                />
            </div>
            <div
                className="flex-1 rounded-lg px-3 py-2 flex items-center gap-3"
                style={{ background: preview.surfaceStrong, border: `1px solid ${preview.border}` }}
            >
                <span className="h-6 w-6 rounded-md" style={{ background: preview.accent, opacity: 0.85 }} />
                <span className="flex-1 flex flex-col gap-1.5">
                    <span className="h-2 w-3/4 rounded-full" style={{ background: preview.text, opacity: 0.8 }} />
                    <span className="h-2 w-1/2 rounded-full" style={{ background: preview.muted }} />
                </span>
            </div>
        </div>
    );
}

export default function AppearanceSettingsPage() {
    const { theme, setTheme } = useTheme();

    return (
        <div className="space-y-6">
            <PageHeader
                title="Appearance"
                subtitle="Choose how the interface looks on this browser"
                icon={Palette}
            />

            <div>
                <h3 className="appearance-section-label text-[10px] font-black uppercase tracking-[0.15em] text-slate-500 mb-1">
                    Interface theme
                </h3>
                <p className="appearance-section-label text-xs text-slate-500 mb-4">
                    Changes apply instantly and are saved to this browser. Only you see them.
                </p>

                <div
                    role="radiogroup"
                    aria-label="Interface theme"
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
                >
                    {THEME_CARDS.map((option) => {
                        const Icon = option.icon;
                        const selected = theme === option.id;
                        return (
                            <button
                                key={option.id}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                onClick={() => setTheme(option.id)}
                                className={`ent-card p-5 text-left w-full transition-shadow duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${selected
                                    ? 'ring-2 ring-primary-600 border-primary-400 shadow-md'
                                    : 'hover:shadow-md'
                                }`}
                            >
                                <ThemePreview preview={option.preview} />

                                <div className="flex items-start gap-3">
                                    <div
                                        className={`p-2 rounded-lg flex-shrink-0 ${selected ? 'bg-primary-600 text-white' : 'bg-slate-100 text-slate-500'
                                            }`}
                                    >
                                        <Icon size={16} />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2">
                                            <h4 className="text-xs font-black uppercase tracking-wider text-slate-900">
                                                {option.name}
                                            </h4>
                                            {selected && (
                                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[8px] font-black uppercase tracking-widest text-emerald-700">
                                                    <Check size={9} /> Active
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[10px] text-slate-500 font-bold leading-relaxed mt-1">
                                            {option.description}
                                        </p>
                                    </div>
                                </div>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="ent-card p-4">
                <p className="text-[10px] text-slate-500 font-bold leading-relaxed">
                    Liquid Glass themes keep main content solid for smooth scrolling: frosted blur is used only on the
                    sidebar, header, and overlays. Motion is reduced automatically when your system asks for it.
                </p>
            </div>
        </div>
    );
}
