import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function ForecastDisclosure({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="border-t border-white/10 pt-1">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}
      className="flex w-full cursor-pointer items-center justify-between rounded py-1.5 text-left font-semibold text-violet-200">
      {title}<ChevronDown aria-hidden size={15} className={`transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
    </button>
    <div className="forecast-disclosure" id={id} data-expanded={open} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  </div>;
}
