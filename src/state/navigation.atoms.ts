import { atom } from 'jotai';

export type ViewMode = 'map' | 'incidents' | 'weather' | 'alerts' | 'layers' | 'analytics' | 'sync';

export const activeViewAtom = atom<ViewMode>('map');
export const sidebarCollapsedAtom = atom(typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches);
