// Que "atrás" del celular cierre la ventana abierta en vez de salir de la página y perder lo escrito.
// Cada ventana abierta suma una entrada al historial; al cerrarla de otra forma, se quita.
// Es puro (el historial entra por parámetro) para poder probarlo.
export interface BackEnv {
  push(): void;             // agrega una entrada marcada como nuestra
  go(delta: number): void;
  isOurs(): boolean;        // ¿la entrada actual es una de las nuestras?
  defer(fn: () => void): void;
}

type Close = () => boolean | void; // false = ahora no se puede cerrar

export function createBackStack(env: BackEnv) {
  const layers: Array<{ close: Close }> = [];
  let entries = 0;
  let ignore = 0;
  let pending = false;

  // Diferido: pasar de un paso a otro de la misma ventana no debe tocar el historial dos veces.
  const sync = () => {
    if (pending) return;
    pending = true;
    env.defer(() => {
      pending = false;
      // Si se navegó a otra página con la ventana abierta, no hay que volver atrás.
      if (!env.isOurs()) entries = 0;
      while (entries < layers.length) { env.push(); entries++; }
      if (entries > layers.length) {
        const extra = entries - layers.length;
        entries = layers.length;
        ignore++;
        env.go(-extra);
      }
    });
  };

  return {
    register(close: Close): () => void {
      const layer = { close };
      layers.push(layer);
      sync();
      return () => {
        const i = layers.indexOf(layer);
        if (i >= 0) { layers.splice(i, 1); sync(); }
      };
    },
    /** Llamar en cada 'popstate'. */
    onPop(): void {
      if (ignore > 0) { ignore--; return; }
      if (entries === 0 || layers.length === 0) return;
      entries--;
      const top = layers.pop()!;
      if (top.close() === false) { layers.push(top); sync(); }
    },
  };
}
