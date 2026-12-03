import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function ForecastMenu({ label, title, icon, action, children }: {
  label: string; title: string; icon: ReactNode; action?: ReactNode; children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(true);
  const id = useId();
  return <section data-forecast-controls data-expanded={expanded} aria-label={label}
    className="forecast-menu grid max-h-[min(68dvh,30rem)] min-w-0 max-w-full overflow-hidden rounded-2xl border border-violet-300/30 bg-neutral-950/95 text-xs text-white shadow-xl">
    <header className="relative flex items-center justify-between px-3 py-2">
      <h2 aria-label={title} className="text-sm font-bold">
        <button type="button" aria-label={(expanded ? 'Minimizar ' : 'Expandir ') + title} aria-expanded={expanded} aria-controls={id}
          className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded py-1 text-left focus-visible:outline-violet-300" onClick={() => setExpanded(open => !open)}>
          {icon}{title}<ChevronDown aria-hidden className={`size-4 text-violet-300 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </h2>
      {action && <div inert={!expanded} className="forecast-menu-action absolute right-3">{action}</div>}
    </header>
    <div id={id} inert={!expanded} className="forecast-menu-body scrollbar-thin min-h-0 max-w-full overflow-x-hidden overflow-y-auto overscroll-contain">
      <div className="space-y-2.5 overflow-x-clip border-t border-white/10 p-3">{children}</div>
    </div>
  </section>;
}
