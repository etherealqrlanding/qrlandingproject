import GoldSparks from './GoldSparks';

// Fondo nocturno de toda la web pública (muro de acceso, home, shows, casa, FAQ, nosotros, términos, contacto, retornos
// de pago), detrás del header y el footer: base azul noche muy oscura, luces azules que se desplazan
// despacio y chispas doradas. No va en el panel admin ni en el portal del recomendador.
//
// Es FIJO a la pantalla: no se mueve con el scroll, así no hay cortes entre secciones ni entre páginas.
// Va como primer hijo de un contenedor `relative isolate` (App.tsx): con -z-10 queda detrás de todo el
// contenido de ese contenedor y por encima de su fondo. Las pantallas no tienen que pintar fondo propio
// opaco o lo tapan.

// Luces en coordenadas de pantalla. Azul noche (no el azul de marca claro), con un único toque cálido
// casi imperceptible: lo dorado lo ponen las chispas.
const LIGHTS: { className: string; color: string; slow: boolean }[] = [
  // Reflejos azul muy profundo y con poca opacidad: el fondo tiene que leerse negro con un tinte azul,
  // nunca "azul claro" (pedido del 13/12).
  { className: '-left-[30vw] -top-[25vh]', color: '#0d14243d', slow: false },
  { className: '-right-[35vw] top-[20vh]', color: '#0b122133', slow: true },
  { className: '-left-[25vw] top-[55vh]', color: '#0c132338', slow: true },
  { className: 'right-[5vw] -bottom-[45vh]', color: '#c8a85a0a', slow: false },
];

export default function NightSky() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* Base: negro con apenas un tinte azul, que baja al negro de la marca */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#030407] via-[#030306] to-[#060607]" />
      {LIGHTS.map((l) => (
        <div
          key={l.className}
          className={`absolute aspect-square w-[max(90vw,900px)] rounded-full ${l.className} ${l.slow ? 'animate-aurora-slow' : 'animate-aurora'}`}
          style={{ backgroundImage: `radial-gradient(circle, ${l.color}, transparent 66%)` }}
        />
      ))}
      <GoldSparks />
    </div>
  );
}
