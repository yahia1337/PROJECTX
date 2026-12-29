import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
  compact?: boolean;
}

function getPageNumbers(current: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);

  if (start > 2) pages.push('ellipsis');
  for (let i = start; i <= end; i += 1) pages.push(i);
  if (end < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

export function PaginationBar({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  itemLabel = 'items',
  compact = false,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  if (totalItems <= pageSize) return null;

  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startItem = (safePage - 1) * pageSize + 1;
  const endItem = Math.min(totalItems, safePage * pageSize);
  const pages = getPageNumbers(safePage, totalPages);

  return (
    <nav
      aria-label="Pagination"
      className={`flex items-center justify-between gap-2 pt-3 border-t border-slate-800/70 ${
        compact ? 'flex-col sm:flex-row lg:flex-col' : 'flex-col sm:flex-row'
      }`}
    >
      <p className="text-xs text-slate-400 tabular-nums">
        {startItem}–{endItem} of {totalItems} {itemLabel}
      </p>

      <div className="flex items-center gap-1.5 flex-wrap justify-center">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          aria-label="Previous page"
          className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl border border-slate-800 bg-[#060918] text-slate-200 hover:border-violet-500/50 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1 text-xs font-medium transition-colors"
        >
          <ChevronLeft className="w-4 h-4 rtl:rotate-180 shrink-0" />
          {!compact && <span className="hidden sm:inline">Prev</span>}
        </button>

        {pages.map((entry, idx) =>
          entry === 'ellipsis' ? (
            <span
              key={`ellipsis-${idx}`}
              aria-hidden="true"
              className="w-6 text-center text-xs text-slate-500 select-none"
            >
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              onClick={() => onPageChange(entry)}
              aria-current={entry === safePage ? 'page' : undefined}
              aria-label={`Page ${entry}`}
              className={`min-w-[40px] min-h-[40px] px-2 rounded-xl border text-xs font-semibold tabular-nums transition-colors ${
                entry === safePage
                  ? 'bg-violet-600 border-violet-500 text-white'
                  : 'border-slate-800 bg-[#060918] text-slate-300 hover:border-slate-600 hover:text-white'
              }`}
            >
              {entry}
            </button>
          )
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          aria-label="Next page"
          className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl border border-slate-800 bg-[#060918] text-slate-200 hover:border-violet-500/50 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1 text-xs font-medium transition-colors"
        >
          {!compact && <span className="hidden sm:inline">Next</span>}
          <ChevronRight className="w-4 h-4 rtl:rotate-180 shrink-0" />
        </button>
      </div>
    </nav>
  );
}
