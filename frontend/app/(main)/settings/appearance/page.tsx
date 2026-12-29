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
        name: 'Light Glass',
        description: 'Soft Aurora mesh with frosted-look RGBA cards, jet-black pills, and zero-blur 60fps performance.',
        icon: Sun,
        preview: {
            background:
                'radial-gradient(ellipse 80% 60% at 10% 10%, rgba(196,224,255,0.85), transparent 65%), radial-gradient(ellipse 70% 60% at 88% 20%, rgba(232,214,255,0.75), transparent 65%), radial-gradient(ellipse 70% 60% at 60% 90%, rgba(255,222,202,0.8), transparent 65%), #f3f6fb',
            surface: 'rgba(255,255,255,0.78)',
            surfaceStrong: 'rgba(255,255,255,0.92)',
            border: 'rgba(255,255,255,0.95)',
            text: '#0f172a',
            muted: '#64748b',
            accent: '#111827',
        },
    },
    {
        id: 'liquid-glass',
        name: 'Frosted Glass',
        description: 'Translucent blurred shell surfaces on a soft daylight gradient.',
        icon: Droplets,
        preview: {
            background:
                'radial-gradient(ellipse 80% 60% at 15% 0%, rgba(125,211,252,0.45), transparent 70%), linear-gradient(180deg, #eef4fb 0%, #e2ecf6 100%)',
            surface: 'rgba(255,255,255,0.62)',
            surfaceStrong: 'rgba(255,255,255,0.8)',
            border: 'rgba(255,255,255,0.9)',
            text: '#0f172a',
            muted: '#475569',
            accent: '#111827',
        },
    },
    {
        id: 'liquid-glass-dark',
        name: 'Dark Glass',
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
                <h3 className="appearance-section-label text-[12px] font-medium text-[#475467] mb-1">
                    Interface theme
                </h3>
                <p className="appearance-section-label text-[12.5px] text-[#667085] mb-4">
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
                                className={`ent-card p-5 text-left w-full transition-shadow duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 ${selected
                                    ? 'ring-2 ring-[#111827] shadow-[var(--shadow-card-hover)]'
                                    : 'hover:shadow-[var(--shadow-card-hover)]'
                                }`}
                            >
                                <ThemePreview preview={option.preview} />

                                <div className="flex items-start gap-3">
                                    <div
                                        className={`p-2 rounded-xl flex-shrink-0 ${selected ? 'bg-[#111827] text-white' : 'bg-[#eef2f6] text-[#475569]'
                                            }`}
                                    >
                                        <Icon size={16} />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2">
                                            <h4 className="text-[13.5px] font-semibold text-[#0f172a]">
                                                {option.name}
                                            </h4>
                                            {selected && (
                                                <span className="ent-badge ent-badge-success">
                                                    <Check size={10} /> Active
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[12px] text-[#64748b] font-normal leading-relaxed mt-1">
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
                <p className="text-[12px] text-[#64748b] font-normal leading-relaxed">
                    Light Glass uses translucent RGBA surfaces over the Aurora mesh with zero backdrop blur so scrolling
                    stays smooth on every device, including older Intel MacBooks. Frosted Glass and Dark Glass add real
                    backdrop blur on shell surfaces and overlays. Motion reduces automatically when your OS requests it.
                </p>
            </div>
        </div>
    );
}
