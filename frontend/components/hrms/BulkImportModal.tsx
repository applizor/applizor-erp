'use client';

import { useState } from 'react';
import api from '@/lib/api';
import { ImportDialog } from '@/components/import-export/ImportDialog';
import { CustomSelect } from '@/components/ui/CustomSelect';

interface BulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

type BulkImportType = 'employees' | 'attendance' | 'shift-roster';

const IMPORT_TYPE_OPTIONS = [
  { label: 'Employee Registry (Bio & Profile Schema)', value: 'employees' },
  { label: 'Daily Attendance Ledger (Check-In/Out Entries)', value: 'attendance' },
  { label: 'Shift Roster Allocations (Weekly Schedules)', value: 'shift-roster' },
];

// Fallbacks only: the server sends the real filename via Content-Disposition.
const TEMPLATE_FILENAMES: Record<BulkImportType, string> = {
  employees: 'employee_import_template.csv',
  attendance: 'attendance_import_template.csv',
  'shift-roster': 'shift_roster_import_template.csv',
};

/**
 * Employees-page bulk import: one shared ImportDialog for the three
 * `/bulk-import` domains. Template and upload requests go through the
 * authenticated axios client (Bearer), never a token in the URL.
 */
export function BulkImportModal({ isOpen, onClose, onSuccess }: BulkImportModalProps) {
  const [importType, setImportType] = useState<BulkImportType>('employees');

  return (
    <ImportDialog
      // Remount on type change so a previous result never sticks to another domain.
      key={importType}
      isOpen={isOpen}
      onClose={onClose}
      title="Bulk Data Registry Upload"
      description={
        <CustomSelect
          label="Target Entity Protocol"
          options={IMPORT_TYPE_OPTIONS}
          value={importType}
          onChange={(value) => setImportType(value as BulkImportType)}
          className="w-full"
        />
      }
      template={{
        label: 'Template',
        filename: TEMPLATE_FILENAMES[importType],
        request: () => api.get(`/bulk-import/templates/${importType}`, { responseType: 'blob' }),
      }}
      upload={(file) => {
        const formData = new FormData();
        formData.append('file', file);
        return api.post(`/bulk-import/${importType}`, formData);
      }}
      onSuccess={(outcome) => {
        if (outcome.successCount > 0) onSuccess?.();
      }}
    />
  );
}
