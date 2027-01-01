export const VIEW_WINDOW_PRESETS = [8, 16, 32] as const;
export type ViewWindowOption = 'all' | (typeof VIEW_WINDOW_PRESETS)[number];

export const RULER_HEIGHT = 22;
export const GUTTER_WIDTH = 160;
export const MIN_LANE_HEIGHT = 28;
export const DEFAULT_TIMELINE_HEIGHT = 160;
export const MIN_TIMELINE_HEIGHT = 80;
export const MAX_TIMELINE_HEIGHT = 520;
