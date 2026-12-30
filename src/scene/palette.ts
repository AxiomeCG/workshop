import { createContext, useContext } from 'react';
import type { Theme } from '../ui/theme';

/** The colors of the 3D view that follow the theme. */
export type Palette = {
  background: string;
  grid: string;
  gridSection: string;
  accent: string;
  edge: string;
  ghost: string;
  /** How dark the shadows are on the floor: a dark floor needs more to show any. */
  shadow: number;
  contact: number;
  light: number;
  /** The scenery of Try it. */
  room: { wall: string; trim: string; floor: string; ink: string; glass: string; paper: string; cover: string };
};

export const PALETTES: Record<Theme, Palette> = {
  light: {
    background: '#F6F7F9',
    grid: '#D9DFE7',
    gridSection: '#C6CED9',
    accent: '#E10600',
    edge: '#2A2F3A',
    ghost: '#2A2F3A',
    shadow: 0.16,
    contact: 0.8,
    light: 1,
    room: {
      wall: '#DADBDE', trim: '#E9EAEC', floor: '#A8A9AC', ink: '#2A2F3A', glass: '#FFF6E8', paper: '#DDDAD2', cover: '#A3150F',
    },
  },
  dark: {
    background: '#11141B',
    grid: '#2A3240',
    gridSection: '#3D4759',
    accent: '#E8232A',
    edge: '#0E1117',
    ghost: '#F3F5F8',
    shadow: 0.5,
    contact: 1,
    light: 0.85,
    room: {
      wall: '#2A303C', trim: '#353C4A', floor: '#1D222C', ink: '#454D5D', glass: '#FFF1DA', paper: '#D9D5CB', cover: '#A3150F',
    },
  },
};

/** The same view with the lights of the room off: enough is left to see where things stand. What is painted keeps its color. */
export const atNight = (palette: Palette): Palette => ({
  ...palette, background: '#0A0B0F', grid: '#12151B', gridSection: '#191D26', edge: '#050608', light: 0.05,
});

const PaletteContext = createContext(PALETTES.light);
export const PaletteProvider = PaletteContext.Provider;
export const usePalette = () => useContext(PaletteContext);
