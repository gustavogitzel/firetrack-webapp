import { atom } from 'jotai';

export type TimelineSpanDays = 7 | 30 | 90 | 365;
export type TimelineTrailFrames = 1 | 3 | 7;
export type TimelineSpeed = 1 | 2 | 4 | 8;

export const TIMELINE_SPANS: Array<{ label: string; days: TimelineSpanDays }> = [
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
  { label: '12m', days: 365 },
];

export const TIMELINE_SPEEDS: TimelineSpeed[] = [1, 2, 4, 8];
export const TIMELINE_TRAILS: Array<{ label: string; frames: TimelineTrailFrames }> = [
  { label: '1 quadro', frames: 1 },
  { label: 'Rastro 3', frames: 3 },
  { label: 'Rastro 7', frames: 7 },
];

export const timelineActiveAtom = atom<boolean>(false);
export const timelineForecastsAtom = atom(false);
export const timelineSpanDaysAtom = atom<TimelineSpanDays>(365);
export const timelineTrailFramesAtom = atom<TimelineTrailFrames>(3);
export const timelineSpeedAtom = atom<TimelineSpeed>(2);
export const timelinePlayingAtom = atom<boolean>(false);

type CursorListener = (frame: number) => void;

class TimelineCursorStore {
  private frame = 0;
  private listeners = new Set<CursorListener>();

  getFrame = (): number => this.frame;

  setFrame = (next: number): void => {
    const clamped = Math.max(0, next);
    if (clamped === this.frame) return;
    this.frame = clamped;
    this.listeners.forEach((listener) => listener(clamped));
  };

  subscribe = (listener: CursorListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export const timelineCursorStore = new TimelineCursorStore();

