// Composición de pasajeros para emails y avisos. Los infantes no ocupan cupo ni pagan entrada, pero
// viajan: tienen que figurar siempre (antes varios textos decían "0 pax" al sumar solo un infante).
export function paxText(adults: number, children: number, infants = 0): string {
  const parts = [`${adults} ad`, `${children} men`];
  if (infants > 0) parts.push(`${infants} inf`);
  return parts.join(' · ');
}

/** Lo que se suma o hay: solo las categorías distintas de cero, en palabras. */
export function paxWords(adults: number, children: number, infants = 0): string {
  const parts = [
    adults > 0 ? `${adults} adulto${adults !== 1 ? 's' : ''}` : '',
    children > 0 ? `${children} menor${children !== 1 ? 'es' : ''}` : '',
    infants > 0 ? `${infants} infante${infants !== 1 ? 's' : ''}` : '',
  ].filter(Boolean);
  return parts.join(', ') || 'sin pasajeros nuevos';
}
