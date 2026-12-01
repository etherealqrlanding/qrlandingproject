import { useEffect, useRef } from 'react';
import { createBackStack } from '../lib/backStack';

const stack = createBackStack({
  push: () => window.history.pushState({ ...(window.history.state ?? {}), tqrLayer: true }, ''),
  go: (delta) => window.history.go(delta),
  isOurs: () => Boolean(window.history.state?.tqrLayer),
  defer: (fn) => { setTimeout(fn, 0); },
});
if (typeof window !== 'undefined') window.addEventListener('popstate', () => stack.onPop());

/** Va dentro de una ventana emergente: mientras está montada, "atrás" la cierra. */
export default function BackClose({ onClose }: { onClose: () => boolean | void }) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => stack.register(() => ref.current()), []);
  return null;
}
