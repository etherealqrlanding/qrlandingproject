import { useEffect, useState } from 'react';

/** Celular: menos de 768 px (el mismo corte `md` de Tailwind). Se actualiza si se gira la pantalla. */
export function useIsPhone(): boolean {
  const query = '(max-width: 767px)';
  const [es, setEs] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setEs(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return es;
}
