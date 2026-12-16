import { useCallback, useState, type ImgHTMLAttributes } from 'react';

interface Props extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'onLoad' | 'onError'> {
  /** Las primeras fotos de la pantalla (lo que se ve al entrar) bajan primero y sin esperar al scroll. */
  priority?: boolean;
}

/**
 * Foto con carga prolija: mientras baja se ve un fondo oscuro con un brillo suave (en vez de un hueco o la foto
 * entrando a tirones) y al llegar aparece con un fundido. Si ya estaba en la caché del navegador no hay parpadeo.
 * Reemplaza a `<img>` en las fotos de casas y servicios; las clases de tamaño las pone quien lo usa.
 */
export default function FadeImg({ priority = false, className = '', loading, ...rest }: Props) {
  const [state, setState] = useState<'loading' | 'loaded' | 'instant' | 'error'>('loading');
  // Si la imagen ya estaba completa al montar (caché), no hace falta el esqueleto ni el fundido.
  const ref = useCallback((el: HTMLImageElement | null) => {
    if (el?.complete && el.naturalWidth > 0) setState((s) => (s === 'loading' ? 'instant' : s));
  }, []);
  const shown = state !== 'loading';
  return (
    <img
      ref={ref}
      {...rest}
      loading={priority ? 'eager' : (loading ?? 'lazy')}
      decoding="async"
      {...(priority ? { fetchPriority: 'high' as const } : {})}
      onLoad={() => setState((s) => (s === 'loading' ? 'loaded' : s))}
      onError={() => setState('error')}
      className={`${className} ${shown ? (state === 'loaded' ? 'img-in' : '') : 'img-skeleton'}`}
    />
  );
}
