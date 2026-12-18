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
        <Dialog isOpen={isOpen} onClose={onClose} title="Save Template Configuration" maxWidth="lg">
                <div className="sm:flex sm:items-start">
                    <div className="mx-auto flex-shrink-0 flex items-center justify-center h-12 w-12 rounded-full bg-primary-50 sm:mx-0 sm:h-10 sm:w-10">
                        <Copy className="h-5 w-5 text-primary-600" aria-hidden="true" />
                    </div>
                    <div className="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-left w-full">
                        <div className="space-y-4">
                            <p className="text-sm text-gray-500">
                                Persist this proposal structure as a reusable template for future operations.
                            </p>
                            <div>
                                <label htmlFor="template-name" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                    Template Name <span className="text-red-500">*</span>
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
                            <div>
                                <label htmlFor="template-category" className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                    Category Tag (Optional)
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
                    </div>
                </div>
                <div className="mt-6 pt-4 border-t border-gray-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={onClose}
                        className="w-full sm:w-auto text-sm"
                    >
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        onClick={onSave}
                        className="w-full sm:w-auto text-sm"
                        variant="primary"
                    >
                        Confirm Save
                    </Button>
                </div>
        </Dialog>
    );
}
