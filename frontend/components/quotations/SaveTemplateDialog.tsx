import React from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

interface SaveTemplateDialogProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: () => void;
    templateName: string;
    setTemplateName: (name: string) => void;
    templateCategory: string;
    setTemplateCategory: (category: string) => void;
}

export default function SaveTemplateDialog({
    isOpen,
    onClose,
    onSave,
    templateName,
    setTemplateName,
    templateCategory,
    setTemplateCategory
}: SaveTemplateDialogProps) {
    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Save as template"
            subtitle="Reuse this quotation structure for future proposals"
            maxWidth="md"
        >
            <div className="space-y-4">
                <div className="flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <Copy className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <p className="text-[12.5px] text-[#64748b] leading-relaxed pt-1">
                        Save the title, line items, and terms as a reusable template.
                    </p>
                </div>

                <div className="ent-form-group">
                    <label htmlFor="template-name" className="ent-label">
                        Template name <span className="text-[#be123c]">*</span>
                    </label>
                    <input
                        id="template-name"
                        type="text"
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        className="ent-input w-full"
                        placeholder="e.g. Website Development Standard"
                        autoFocus
                    />
                </div>

                <div className="ent-form-group">
                    <label htmlFor="template-category" className="ent-label">
                        Category (optional)
                    </label>
                    <input
                        id="template-category"
                        type="text"
                        value={templateCategory}
                        onChange={(e) => setTemplateCategory(e.target.value)}
                        className="ent-input w-full"
                        placeholder="e.g. Software Services"
                    />
                </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-900/[0.06] flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <Button
                    type="button"
                    variant="secondary"
                    onClick={onClose}
                    className="w-full sm:w-auto whitespace-nowrap"
                >
                    Cancel
                </Button>
                <Button
                    type="button"
                    onClick={onSave}
                    className="w-full sm:w-auto whitespace-nowrap"
                    variant="primary"
                >
                    Save template
                </Button>
            </div>
        </Dialog>
    );
}
