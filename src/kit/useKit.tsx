import { useThree } from '@react-three/fiber';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { HardwareKind } from '../model/assemblySchema';
import { hardwareLibrary } from './hardwareKit';
import { KitLibrary, type KitModel } from './kitAssets';

/** Without a library, everything is drawn by the app itself. */
export const KitContext = createContext<KitLibrary | null>(null);
/** The slides, hinges, screws: a list of its own, read when a model has some. */
export const HardwareContext = createContext<KitLibrary | null>(null);

/** Belongs inside the canvas: its cleanup runs once what it lent is gone, when the model changes or the view goes away. */
export function KitProvider({ children }: { children: ReactNode }) {
  const [library] = useState(() => new KitLibrary());
  const [hardware] = useState(() => hardwareLibrary());
  useEffect(() => () => library.dispose(), [library]);
  useEffect(() => () => hardware.dispose(), [hardware]);
  return (
    <KitContext.Provider value={library}>
      <HardwareContext.Provider value={hardware}>{children}</HardwareContext.Provider>
    </KitContext.Provider>
  );
}

/** The file of the kit with this id, or null until it is there. */
export const useKitModel = (id: string | null): KitModel | null => useModelOf(useContext(KitContext), id);
export const useHardwareModel = (kind: HardwareKind): KitModel | null => useModelOf(useContext(HardwareContext), kind);

function useModelOf(library: KitLibrary | null, id: string | null): KitModel | null {
  const invalidate = useThree((state) => state.invalidate);
  const [found, setFound] = useState<{ id: string; model: KitModel } | null>(null);
  useEffect(() => {
    if (!library || !id) return;
    let current = true;
    void library.open(id).then((model) => {
      if (!current || !model) return;
      setFound({ id, model });
      invalidate();
    });
    return () => {
      current = false;
    };
  }, [library, id, invalidate]);
  return found && found.id === id ? found.model : null;
}
