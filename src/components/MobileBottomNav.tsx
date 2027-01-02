import {
  CandlestickChart,
  Layers,
  Terminal,
  BellRing,
  SlidersHorizontal,
} from 'lucide-react';

export type MobilePanel = 'chart' | 'heatmap';

interface MobileBottomNavProps {
  activePanel: MobilePanel;
  showChart: boolean;
  showHeatmap: boolean;
  commandOpen: boolean;
  signalsOpen: boolean;
  settingsOpen: boolean;
  signalBadgeCount: number;
  isRunning: boolean;
  onSelectChart: () => void;
  onSelectHeatmap: () => void;
  onSelectCommand: () => void;
  onSelectSignals: () => void;
  onSelectSettings: () => void;
}

export function MobileBottomNav({
  activePanel,
  showChart,
  showHeatmap,
  commandOpen,
  signalsOpen,
  settingsOpen,
  signalBadgeCount,
  isRunning,
  onSelectChart,
  onSelectHeatmap,
  onSelectCommand,
  onSelectSignals,
  onSelectSettings,
}: MobileBottomNavProps) {
  // Strictly single active tab (segmented/radio semantics — never highlight two tabs at once)
  const activeTab: MobilePanel | 'command' | 'signals' | 'settings' = settingsOpen
    ? 'settings'
    : signalsOpen
      ? 'signals'
      : commandOpen
        ? 'command'
        : activePanel;

  const items = [
    {
      key: 'chart' as const,
      label: 'Grafik',
      Icon: CandlestickChart,
      active: activeTab === 'chart',
      onClick: onSelectChart,
      badge: 0,
      dot: false,
      ariaLabel: `Grafik paneli (katman ${showChart ? 'açık' : 'kapalı'})`,
    },
    {
      key: 'heatmap' as const,
      label: 'Isı',
      Icon: Layers,
      active: activeTab === 'heatmap',
      onClick: onSelectHeatmap,
      badge: 0,
      dot: false,
      ariaLabel: `Isı haritası paneli (katman ${showHeatmap ? 'açık' : 'kapalı'})`,
    },
    {
      key: 'command' as const,
      label: 'Komuta',
      Icon: Terminal,
      active: activeTab === 'command',
      onClick: onSelectCommand,
      badge: 0,
      dot: isRunning,
      ariaLabel: 'Komuta alt paneli',
    },
    {
      key: 'signals' as const,
      label: 'Sinyal',
      Icon: BellRing,
      active: activeTab === 'signals',
      onClick: onSelectSignals,
      badge: signalBadgeCount,
      dot: false,
      ariaLabel: `Sinyaller paneli${signalBadgeCount > 0 ? ` (${signalBadgeCount})` : ''}`,
    },
    {
      key: 'settings' as const,
      label: 'Ayarlar',
      Icon: SlidersHorizontal,
      active: activeTab === 'settings',
      onClick: onSelectSettings,
      badge: 0,
      dot: false,
      ariaLabel: 'Ayarlar ve optimizasyon',
    },
  ];

  return (
    <nav
      className="mobile-bottom-nav glass-surface fixed bottom-0 left-0 right-0 z-[1200] md:hidden border-t border-[var(--border-strong)]/80 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      aria-label="Mobil alt navigasyon"
    >
      <div className="mobile-bottom-nav-inner grid grid-cols-5 h-[56px] sm:h-[52px]">
        {items.map(({ key, label, Icon, active, onClick, badge, dot, ariaLabel }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            aria-label={ariaLabel}
            aria-current={active ? 'page' : undefined}
            className={`mobile-bottom-nav-btn relative flex flex-col items-center justify-center gap-1 min-h-[44px] text-[10px] font-semibold cursor-pointer touch-manipulation transition-all duration-150 ${
              active
                ? 'text-[var(--primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
            }`}
          >
            {active && (
              <span
                className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2.5px] rounded-b-full bg-[var(--primary)] shadow-[0_0_8px_var(--primary)]"
                aria-hidden="true"
              />
            )}
            <span
              className={`relative inline-flex items-center justify-center px-2.5 py-0.5 rounded-full transition-all duration-150 ${
                active ? 'bg-[var(--primary-soft)] scale-105' : ''
              }`}
            >
              <Icon size={17} strokeWidth={active ? 2.2 : 1.8} />
              {badge > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--primary)] text-[#090c10] text-[9px] font-mono-tabular font-bold flex items-center justify-center leading-none shadow-sm">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
              {dot && badge === 0 && (
                <span
                  className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-[var(--positive)] anim-live-dot"
                  aria-hidden="true"
                />
              )}
            </span>
            <span className="leading-none tracking-tight">{label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
