import { useState } from 'react';
import SellerTeamSection from '../../components/seller/SellerTeamSection';
import SellerTeamStats from '../../components/seller/SellerTeamStats';
import Tabs from '../../components/ui/Tabs';
import { ChartColumn, Users } from 'lucide-react';

type Tab = 'team' | 'stats';

export default function SellerTeam() {
  const [tab, setTab] = useState<Tab>('team');

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-4 md:space-y-6">
      <header>
        <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">Mi Equipo</h1>
        <p className="mt-1 text-sm text-cream/50">
          Sub-recomendadores que venden bajo tu mismo código (ej. conserjes de un hotel) — alta, PIN, y quién cerró cada venta.
        </p>
      </header>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'team', label: 'Equipo', icon: Users },
          { id: 'stats', label: 'Estadísticas', icon: ChartColumn },
        ]}
      />

      {tab === 'team' ? <SellerTeamSection /> : <SellerTeamStats />}
    </div>
  );
}
