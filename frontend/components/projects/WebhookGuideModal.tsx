'use client';

import React from 'react';
import { Slack, Info, ExternalLink } from 'lucide-react';
import Portal from '@/components/ui/Portal';
import { Dialog } from '@/components/ui/Dialog';

interface WebhookGuideModalProps {
    type: 'slack' | 'teams';
    onClose: () => void;
}

export default function WebhookGuideModal({ type, onClose }: WebhookGuideModalProps) {
    return (
        <Portal>
            <Dialog
                isOpen={true}
                onClose={onClose}
                title="Webhook setup guide"
                subtitle="Configure third-party channel notifications"
                maxWidth="2xl"
            >
                <div className="space-y-6 max-h-[65vh] overflow-y-auto custom-scrollbar pr-1">
                        {/* Slack Section */}
                        {type === 'slack' && (
                            <section className="space-y-4">
                                <div className="flex items-center gap-3 text-slate-900">
                                    <div className="w-9 h-9 rounded-full bg-[#E01E5A]/10 text-[#E01E5A] flex items-center justify-center shrink-0">
                                        <Slack size={18} />
                                    </div>
                                    <h4 className="text-sm font-semibold">How to get a Slack webhook</h4>
                                </div>

                                <div className="bg-white/70 rounded-xl p-5 border border-slate-900/[0.08] space-y-4">
                                    <ol className="space-y-2.5 text-xs font-medium text-slate-700 list-decimal pl-5">
                                        <li>Go to <a href="https://api.slack.com/apps" target="_blank" className="text-slate-900 underline underline-offset-2 inline-flex items-center gap-1">Slack API Apps <ExternalLink size={11} /></a></li>
                                        <li>Click <strong>&ldquo;Create New App&rdquo;</strong> and choose <strong>&ldquo;From scratch&rdquo;</strong>.</li>
                                        <li>Name it (e.g. &ldquo;Applizor Bot&rdquo;) and select your workspace.</li>
                                        <li>From the <strong>Features</strong> menu, select <strong>&ldquo;Incoming Webhooks&rdquo;</strong>.</li>
                                        <li>Toggle <strong>&ldquo;Activate Incoming Webhooks&rdquo;</strong> to <strong>On</strong>.</li>
                                        <li>Click <strong>&ldquo;Add New Webhook to Workspace&rdquo;</strong> at the bottom.</li>
                                        <li>Pick a channel and click <strong>&ldquo;Allow&rdquo;</strong>.</li>
                                        <li>Copy the <strong>Webhook URL</strong> and paste it into Applizor.</li>
                                    </ol>
                                    <div className="p-3 bg-[#111827] rounded-xl text-[11px] font-mono text-emerald-300 overflow-x-auto">
                                        [Your Webhook URL will appear here]
                                    </div>
                                </div>
                            </section>
                        )}

                        {/* MS Teams Section */}
                        {type === 'teams' && (
                            <section className="space-y-4">
                                <div className="flex items-center gap-3 text-slate-900">
                                    <div className="w-9 h-9 rounded-full bg-[#444791]/10 text-[#444791] flex items-center justify-center shrink-0">
                                        <span className="font-semibold text-xs">MS</span>
                                    </div>
                                    <h4 className="text-sm font-semibold">How to get a Microsoft Teams webhook</h4>
                                </div>

                                <div className="bg-white/70 rounded-xl p-5 border border-slate-900/[0.08] space-y-4">
                                    <ol className="space-y-2.5 text-xs font-medium text-slate-700 list-decimal pl-5">
                                        <li>Open Microsoft Teams and go to the channel you want to notify.</li>
                                        <li>Click <strong>&ldquo;...&rdquo; (More options)</strong> next to the channel name.</li>
                                        <li>Select <strong>&ldquo;Connectors&rdquo;</strong> (or &ldquo;Workflows&rdquo; in newer versions).</li>
                                        <li>Search for <strong>&ldquo;Incoming Webhook&rdquo;</strong> and click <strong>&ldquo;Add / Configure&rdquo;</strong>.</li>
                                        <li>Provide a name (e.g. &ldquo;Applizor Alerts&rdquo;) and click <strong>&ldquo;Create&rdquo;</strong>.</li>
                                        <li>Copy the <strong>URL</strong> presented on the screen.</li>
                                    </ol>
                                    <div className="p-3 bg-[#111827] rounded-xl text-[11px] font-mono text-emerald-300 overflow-x-auto">
                                        [Your Webhook URL will appear here]
                                    </div>
                                </div>
                            </section>
                        )}

                        {/* Tips */}
                        <div className="ent-tip-card p-4 flex items-start gap-3">
                            <span className="w-7 h-7 rounded-full bg-white text-violet-700 flex items-center justify-center shrink-0">
                                <Info size={14} />
                            </span>
                            <p className="text-xs font-medium text-slate-700 leading-relaxed">
                                <strong className="text-slate-900">Tip:</strong> Test your webhook by creating a &ldquo;Task Created&rdquo; automation rule first to confirm delivery in your channel.
                            </p>
                        </div>
                </div>

                <div className="pt-4 mt-5 border-t border-slate-100 flex justify-end">
                    <button
                        type="button"
                        onClick={onClose}
                        className="btn-primary px-6 whitespace-nowrap"
                    >
                        Got it
                    </button>
                </div>
            </Dialog>
        </Portal>
    );
}
