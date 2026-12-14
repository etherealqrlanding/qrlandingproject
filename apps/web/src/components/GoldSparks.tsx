// Chispas doradas que suben y titilan. Las usa el fondo nocturno de la web pública (NightSky) y el
// hero de la home, encima de sus fotos.
//
// Va dentro de un contenedor posicionado (relative, absolute o fixed). Son capas aria-hidden, sin
// eventos y sin hijos: el movimiento usa transform solo en ellas (nunca en un ancestro de un modal
// fixed). Animación spark-rise en index.css; con "reducir movimiento" no se ven.

interface Spark {
  left: number; // %
  bottom: number; // %
  size: number; // px
  dur: number; // s
  delay: number; // s
}

// Posiciones fijas (no al azar) para que el render sea siempre igual.
const SPARKS: Spark[] = [
  { left: 6, bottom: 12, size: 3, dur: 9, delay: 0 },
  { left: 14, bottom: 48, size: 2, dur: 11, delay: 3.5 },
  { left: 22, bottom: 22, size: 4, dur: 10, delay: 6 },
  { left: 31, bottom: 70, size: 2, dur: 8, delay: 1.5 },
  { left: 39, bottom: 8, size: 3, dur: 12, delay: 4.5 },
  { left: 47, bottom: 55, size: 2, dur: 9, delay: 7.5 },
  { left: 55, bottom: 30, size: 3, dur: 11, delay: 2 },
  { left: 63, bottom: 78, size: 2, dur: 10, delay: 5.5 },
  { left: 71, bottom: 15, size: 4, dur: 9, delay: 8 },
  { left: 79, bottom: 60, size: 2, dur: 12, delay: 0.8 },
  { left: 86, bottom: 35, size: 3, dur: 10, delay: 3 },
  { left: 93, bottom: 10, size: 2, dur: 8, delay: 6.5 },
  { left: 10, bottom: 85, size: 2, dur: 11, delay: 9 },
  { left: 90, bottom: 82, size: 3, dur: 9, delay: 4 },
];

interface Props {
  /** Cuántas veces repetir el set, para cubrir más superficie (cada copia va corrida). */
  density?: 1 | 2 | 3;
}

export default function GoldSparks({ density = 1 }: Readonly<Props>) {
  const sparks = Array.from({ length: density }, (_, copy) =>
    SPARKS.map((s) => ({
      ...s,
      // Cada copia se corre en altura, de lado y en tiempo para no superponerse con la anterior.
      bottom: (s.bottom + copy * 37) % 95,
      left: (s.left + copy * 7) % 97,
      delay: s.delay + copy * 2.3,
      key: `${copy}-${s.left}-${s.bottom}`,
    })),
  ).flat();

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {sparks.map((s) => (
        <span
          key={s.key}
          className="absolute rounded-full bg-[#f3dfa6] shadow-[0_0_10px_3px_rgba(200,168,90,0.75)] animate-spark"
          style={{
            left: `${s.left}%`,
            bottom: `${s.bottom}%`,
            width: s.size + 1,
            height: s.size + 1,
            animationDelay: `${s.delay}s`,
            '--spark-dur': `${s.dur}s`,
          } as React.CSSProperties}
        />
      ))}
    </div>
  );
}
