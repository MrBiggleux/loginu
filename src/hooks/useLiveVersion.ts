import { useEffect, useRef, useState } from 'react';

/**
 * Version des données d'une vue pour les calculs lourds (statistiques, chronologie, profil,
 * erreurs des signets, puces de niveau) : elle suit tout de suite un changement de requête
 * ou de sources (`generation`), mais au plus une fois toutes les `interval` ms pendant un
 * suivi en temps réel (`dataVersion`, à chaque lecture) : le moteur et l'interface restent
 * libres pour la grille, même sur des millions de lignes.
 */
export function useLiveVersion(generation: number, dataVersion: number, interval: number) {
  const [version, setVersion] = useState(dataVersion);
  const last = useRef(0);
  useEffect(() => {
    if (dataVersion === version) return;
    const timer = setTimeout(
      () => {
        last.current = Date.now();
        setVersion(dataVersion);
      },
      Math.max(0, last.current + interval - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [dataVersion, version, interval]);
  return `${generation}.${version}`;
}
