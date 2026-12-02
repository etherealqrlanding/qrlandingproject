import { Car, Handshake, Hotel, Mic, Plane, ShoppingBag, Star, type LucideIcon } from 'lucide-react';

// Ícono de cada perfil de recomendador para el admin (el emoji de lib/sellerKinds queda para el cartel público).
const ICONS: Record<string, LucideIcon> = {
  recepcion: Hotel, choferes: Car, guias: Mic, agencias: Plane, freelance: Handshake, comercios: ShoppingBag,
};

export default function SellerKindIcon({ kind, className = 'h-3.5 w-3.5' }: Readonly<{ kind: string | null | undefined; className?: string }>) {
  const Icon = (kind && ICONS[kind]) || Star;
  return <Icon className={className} strokeWidth={1.8} aria-hidden />;
}
