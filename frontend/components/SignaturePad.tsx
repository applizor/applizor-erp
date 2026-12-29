'use client';

import { useRef } from 'react';
import SignatureCanvas from 'react-signature-canvas';
import { useTheme } from '@/context/ThemeContext';

interface SignaturePadProps {
    onSave: (signature: string) => void;
    disabled?: boolean;
}

export default function SignaturePad({ onSave, disabled = false }: SignaturePadProps) {
    const sigCanvas = useRef<SignatureCanvas>(null);
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const clear = () => {
        sigCanvas.current?.clear();
        onSave(''); // Clear the saved signature
    };

    const handleEnd = () => {
        // Automatically save signature when user finishes drawing
        if (!sigCanvas.current?.isEmpty()) {
            const dataURL = sigCanvas.current?.toDataURL();
            if (dataURL) {
                onSave(dataURL);
            }
        }
    };

    return (
        <div className="space-y-3">
            <div className={`border rounded-xl overflow-hidden ${isGlass ? 'border-[color:var(--glass-border-soft)] bg-[color:var(--glass-bg-strong)]' : 'border-slate-900/[0.12] bg-white shadow-[var(--shadow-sm)]'}`}>
                <SignatureCanvas
                    ref={sigCanvas}
                    onEnd={handleEnd}
                    canvasProps={{
                        className: 'w-full h-40 cursor-crosshair',
                        style: { touchAction: 'none' }
                    }}
                    backgroundColor="white"
                />
            </div>
            <div className="flex justify-between items-center">
                <p className={`text-xs ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-[#64748b]'}`}>Sign above using your mouse or touch screen</p>
                <button
                    type="button"
                    onClick={clear}
                    disabled={disabled}
                    className={`text-sm underline disabled:opacity-50 ${isGlass ? 'text-[color:var(--glass-text-muted)] hover:text-[color:var(--glass-accent)]' : 'text-[#475569] hover:text-[#0f172a]'}`}
                >
                    Clear
                </button>
            </div>
        </div>
    );
}
