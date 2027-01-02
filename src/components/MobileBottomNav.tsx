import {
  CandlestickChart,
  Layers,
  Terminal,
  BellRing,
  SlidersHorizontal,
  ChevronUp,
  ChevronDown,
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
      layerVisible: showChart,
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
      layerVisible: showHeatmap,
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
      layerVisible: undefined as boolean | undefined,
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
      layerVisible: undefined as boolean | undefined,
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
      layerVisible: undefined as boolean | undefined,
      ariaLabel: 'Ayarlar ve optimizasyon',
    },
  ];

  return (
    <nav
      className="mobile-bottom-nav fixed bottom-0 left-0 right-0 z-[1200] md:hidden border-t border-[var(--border-strong)] bg-[var(--panel-bg)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      aria-label="Mobil alt navigasyon"
    >
      <div className="mobile-bottom-nav-inner grid grid-cols-5 h-[56px] sm:h-[52px]">
        {items.map(({ key, label, Icon, active, onClick, badge, dot, layerVisible, ariaLabel }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            aria-label={ariaLabel}
            aria-current={active ? 'page' : undefined}
            className={`mobile-bottom-nav-btn relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-semibold cursor-pointer touch-manipulation transition-colors ${
              active
                ? 'text-[var(--primary)] bg-[var(--primary-soft)]/50'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
            }`}
          >
            {active && (
              <span
                className="absolute top-0 left-3 right-3 h-[2px] rounded-b bg-[var(--primary)]"
                aria-hidden="true"
              />
            )}
            <span className="relative inline-flex items-center justify-center">
              <Icon size={18} strokeWidth={active ? 2.2 : 1.8} />
              {badge > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--primary)] text-[#090c10] text-[9px] font-mono-tabular font-bold flex items-center justify-center leading-none">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
              {dot && badge === 0 && (
                <span
                  className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-[var(--positive)] anim-live-dot"
                  aria-hidden="true"
                />
              )}
              {layerVisible !== undefined && (
                <span
                  className={`absolute -top-0.5 -right-1.5 w-1.5 h-1.5 rounded-full ${
                    layerVisible
                      ? 'bg-[var(--positive)]'
                      : 'border border-[var(--text-muted)] bg-transparent'
                  }`}
                  aria-hidden="true"
                />
              )}
            </span>
            <span className="inline-flex items-center gap-0.5 leading-none">
              <span>{label}</span>
              {layerVisible !== undefined &&
                (layerVisible ? (
                  <ChevronUp size={9} strokeWidth={2.5} aria-hidden="true" />
                ) : (
                  <ChevronDown size={9} strokeWidth={2.5} aria-hidden="true" />
                ))}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}
