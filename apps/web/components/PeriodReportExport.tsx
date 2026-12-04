'use client';

import { Download } from 'lucide-react';

/** Tải CSV (đã dựng sẵn ở máy chủ, BOM UTF-8). Chỉ là số tham khảo. */
export function PeriodReportExport({
  csv,
  fileName,
}: {
  readonly csv: string;
  readonly fileName: string;
}) {
  return (
    <div className="bao-cao-export">
      <button
        type="button"
        className="copy-value"
        onClick={() => {
          const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = fileName;
          a.click();
          URL.revokeObjectURL(url);
        }}
      >
        <Download size={14} aria-hidden="true" /> Tải CSV
      </button>
    </div>
  );
}
