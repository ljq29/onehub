import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { FontCategory, FontOption, MonoFont, SansFont } from '../config/fonts.js';
import { applyFontOption, persistFontOption, readStoredFontOption } from '../utils/fontPreferences.js';

interface FontContextValue {
  sansFont: SansFont;
  monoFont: MonoFont;
  setSansFont: (font: SansFont) => void;
  setMonoFont: (font: MonoFont) => void;
  resetFonts: () => void;
}

const FontContext = createContext<FontContextValue | undefined>(undefined);

const getStorage = (): Storage | undefined => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
};

export const FontProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [sansFont, setSansFontState] = useState<SansFont>(
    () => readStoredFontOption(getStorage(), 'sans') as SansFont,
  );
  const [monoFont, setMonoFontState] = useState<MonoFont>(
    () => readStoredFontOption(getStorage(), 'mono') as MonoFont,
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      applyFontOption(document.documentElement, 'sans', sansFont);
    }
  }, [sansFont]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      applyFontOption(document.documentElement, 'mono', monoFont);
    }
  }, [monoFont]);

  const updateFont = useCallback((category: FontCategory, font: FontOption) => {
    persistFontOption(getStorage(), category, font);
    if (category === 'sans') {
      setSansFontState(font as SansFont);
    } else {
      setMonoFontState(font as MonoFont);
    }
  }, []);

  const setSansFont = useCallback((font: SansFont) => updateFont('sans', font), [updateFont]);
  const setMonoFont = useCallback((font: MonoFont) => updateFont('mono', font), [updateFont]);

  const resetFonts = useCallback(() => {
    updateFont('sans', 'theme');
    updateFont('mono', 'theme');
  }, [updateFont]);

  return (
    <FontContext.Provider value={{ sansFont, monoFont, setSansFont, setMonoFont, resetFonts }}>
      {children}
    </FontContext.Provider>
  );
};

export const useFont = (): FontContextValue => {
  const context = useContext(FontContext);
  if (!context) {
    throw new Error('useFont must be used within a FontProvider');
  }
  return context;
};
