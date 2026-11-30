// Menú de inicio del asistente (lógica pura, testeada en assistantMenu.test.ts).
//
// Dos tipos de opción: las que preguntan directo y las que dejan la frase empezada en el cuadro de texto
// (`completar`) porque falta un dato que solo sabe el admin. Las fechas van escritas en la pregunta: así
// el asistente no tiene que adivinar qué día es "hoy" o "este mes".

export interface MenuOption { texto: string; pregunta: string; completar?: boolean }
export interface MenuGroup { id: string; icono: string; titulo: string; detalle: string; opciones: MenuOption[] }

/** La fecha de Buenos Aires (UTC-3, sin horario de verano) como 'YYYY-MM-DD'. */
const diaBA = (now: Date) => new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
const sumarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lindo = (dia: string) => dia.split('-').reverse().join('/');

export function buildAssistantMenu(now: Date, { tablero }: { tablero: boolean }): MenuGroup[] {
  const hoy = diaBA(now);
  const inicioDeMes = `${hoy.slice(0, 8)}01`;
  const hace30 = sumarDias(hoy, -29);
  const diaDeSemana = new Date(`${hoy}T00:00:00Z`).getUTCDay();
  // El próximo sábado (hoy, si hoy es sábado).
  const sabado = sumarDias(hoy, (6 - diaDeSemana + 7) % 7);
  const esteMes = `del ${lindo(inicioDeMes)} al ${lindo(hoy)}`;

  return [
    {
      id: 'tickets', icono: '🎫', titulo: 'Tickets', detalle: 'Reportar fallas y pedir mejoras',
      opciones: [
        { texto: 'Reportar una falla', pregunta: 'Quiero reportar una falla: ', completar: true },
        { texto: 'Pedir una mejora o función nueva', pregunta: 'Quiero pedir una mejora: ', completar: true },
        ...(tablero ? [
          { texto: 'Ver qué hay pendiente', pregunta: '¿Qué tickets hay pendientes y en qué lista está cada uno?' },
          { texto: 'Estado de un ticket', pregunta: '¿En qué está el ticket ', completar: true },
          { texto: '¿Ya se reportó algo?', pregunta: '¿Ya hay algún ticket sobre ', completar: true },
        ] : []),
      ],
    },
    {
      id: 'estadisticas', icono: '📊', titulo: 'Estadísticas', detalle: 'Ventas, ranking y medios de pago',
      opciones: [
        { texto: 'Cómo venimos hoy', pregunta: `¿Cómo venimos hoy, ${lindo(hoy)}?` },
        { texto: 'Ventas de este mes por casa', pregunta: `Mostrame las ventas pagadas por casa, ${esteMes}, con cantidad de órdenes y total.` },
        { texto: 'Mejores recomendadores del mes', pregunta: `Ranking de recomendadores por ventas pagadas ${esteMes}.` },
        { texto: 'Medios de pago (30 días)', pregunta: `¿Cuánto se cobró por cada medio de pago del ${lindo(hace30)} al ${lindo(hoy)}?` },
        { texto: 'Ventas mes por mes', pregunta: 'Mostrame las ventas pagadas mes por mes: cantidad de órdenes y total.' },
        { texto: 'Nacionalidad de los clientes', pregunta: '¿De qué nacionalidades son los clientes con órdenes pagadas? Las 10 principales.' },
      ],
    },
    {
      id: 'ordenes', icono: '🧾', titulo: 'Órdenes', detalle: 'Buscar y revisar reservas',
      opciones: [
        { texto: 'Buscar una orden o un cliente', pregunta: 'Buscá la orden o el cliente: ', completar: true },
        { texto: 'Revisar un problema con una orden', pregunta: 'Tengo un problema con la orden ', completar: true },
        { texto: 'Efectivo pendiente de cobro', pregunta: '¿Qué órdenes en efectivo están pendientes de cobro?' },
        { texto: '¿Hay algo raro?', pregunta: '¿Hay algo raro en las últimas 48 horas?' },
      ],
    },
    {
      id: 'disponibilidad', icono: '📅', titulo: 'Disponibilidad', detalle: 'Cupos libres y reservas en curso',
      opciones: [
        { texto: 'Cupos de hoy', pregunta: `¿Cuántos lugares quedan para hoy, ${lindo(hoy)}?` },
        { texto: `Cupos del sábado ${lindo(sabado).slice(0, 5)}`, pregunta: `¿Cuántos lugares quedan para el sábado ${lindo(sabado)}?` },
        { texto: 'Cupos de otra fecha', pregunta: '¿Cuántos lugares quedan para el ', completar: true },
        { texto: 'Una casa en una fecha', pregunta: '¿Hay lugar? Decime los cupos libres de esta casa y fecha: ', completar: true },
        { texto: 'Fechas cerradas o con cupo cambiado', pregunta: `¿Qué fechas desde el ${lindo(hoy)} están cerradas a mano o tienen un cupo distinto?` },
        { texto: 'Cupos en espera ahora', pregunta: '¿Hay clientes pagando ahora mismo (cupos en espera)?' },
      ],
    },
    {
      id: 'recomendadores', icono: '🤝', titulo: 'Recomendadores', detalle: 'Cuentas, permisos y liquidaciones',
      opciones: [
        { texto: 'Lista de recomendadores', pregunta: 'Listá los recomendadores activos con su código, perfil y permisos.' },
        { texto: 'Ver uno en particular', pregunta: 'Mostrame cómo viene el recomendador ', completar: true },
        { texto: 'Comisiones por liquidar', pregunta: '¿A qué recomendadores les debemos comisión y cuánto a cada uno?' },
        { texto: 'Efectivo por rendir', pregunta: '¿Qué recomendadores tienen neto en efectivo por rendir y cuánto?' },
        { texto: 'Sin ventas en 30 días', pregunta: `¿Qué recomendadores activos no tienen ventas desde el ${lindo(hace30)}?` },
        { texto: 'Alta de un recomendador', pregunta: '¿Cómo cargo un recomendador nuevo y qué permisos le puedo dar?' },
      ],
    },
    {
      id: 'productos', icono: '💃', titulo: 'Productos', detalle: 'Casas, servicios y precios',
      opciones: [
        { texto: 'Casas y servicios activos', pregunta: '¿Qué casas están activas y qué servicios tiene cada una?' },
        { texto: 'Precios de una casa', pregunta: 'Mostrame los precios, el traslado y el cupo de la casa ', completar: true },
        { texto: 'Días en que opera cada casa', pregunta: '¿Qué días de la semana opera cada casa activa?' },
        { texto: 'Precios de menor a revisar', pregunta: '¿Qué servicios activos tienen el precio de menor en exactamente la mitad del de adulto?' },
        { texto: 'Lo que está desactivado', pregunta: '¿Qué casas y servicios están desactivados?' },
        { texto: 'Editar un producto', pregunta: '¿Cómo cambio los precios, el cupo o los días de un servicio?' },
      ],
    },
    {
      id: 'guias', icono: '📘', titulo: 'Guías', detalle: 'Cómo funciona y cómo se hace',
      opciones: [
        { texto: 'Cancelar o reintegrar', pregunta: '¿Cómo cancelo o reintegro una orden?' },
        { texto: 'Modificar una reserva', pregunta: '¿Cómo sumo o quito pasajeros de una reserva?' },
        { texto: 'Liquidar a un recomendador', pregunta: '¿Cómo se liquida a un recomendador, paso a paso?' },
        { texto: 'Cómo se calcula la comisión', pregunta: '¿Cómo se calcula la comisión online y en efectivo?' },
        { texto: 'Preguntar cómo funciona algo', pregunta: '¿Cómo funciona ', completar: true },
      ],
    },
  ];
}
