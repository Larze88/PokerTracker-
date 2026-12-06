import {
  BarChart3,
  Grid2x2,
  LayoutDashboard,
  Layers,
  Settings,
  Spade,
  Target,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

/** Die sieben Hauptbereiche (Projektauftrag Kapitel 4). */
export const MAIN_NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/sessions', label: 'Sessions', icon: Layers },
  { to: '/bankroll', label: 'Bankroll', icon: Wallet },
  { to: '/statistiken', label: 'Statistiken', icon: BarChart3 },
  { to: '/handanalyse', label: 'Handanalyse', icon: Spade },
  { to: '/ziele', label: 'Ziele', icon: Target },
  { to: '/einstellungen', label: 'Einstellungen', icon: Settings },
];

/** Mobil: vier Hauptbereiche + „Mehr“ (Handanalyse, Ziele, Einstellungen). */
export const MOBILE_NAV: NavItem[] = [...MAIN_NAV.slice(0, 4), { to: '/mehr', label: 'Mehr', icon: Grid2x2 }];
export const MORE_NAV: NavItem[] = MAIN_NAV.slice(4);
