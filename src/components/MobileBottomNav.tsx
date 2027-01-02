import {
  CandlestickChart,
  Layers,
  Terminal,
  BellRing,
  SlidersHorizontal,
} from 'lucide-react';

interface MobileBottomNavProps {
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
  const chartActive = showChart && !commandOpen && !signalsOpen && !settingsOpen;
  const heatmapActive = showHeatmap && !commandOpen && !signalsOpen && !settingsOpen;

  const items = [
    {
      key: 'chart',
      label: 'Grafik',
      Icon: CandlestickChart,
      active: chartActive,
      onClick: onSelectChart,
      badge: 0,
      dot: false,
    },
    {
      key: 'heatmap',
      label: 'Isı',
      Icon: Layers,
      active: heatmapActive,
      onClick: onSelectHeatmap,
      badge: 0,
      dot: false,
    },
    {
      key: 'command',
      label: 'Komuta',
      Icon: Terminal,
      active: commandOpen,
      onClick: onSelectCommand,
      badge: 0,
      dot: isRunning,
    },
    {
      key: 'signals',
      label: 'Sinyal',
      Icon: BellRing,
      active: signalsOpen,
      onClick: onSelectSignals,
      badge: signalBadgeCount,
      dot: false,
    },
    {
      key: 'settings',
      label: 'Ayarlar',
      Icon: SlidersHorizontal,
      active: settingsOpen,
      onClick: onSelectSettings,
      badge: 0,
      dot: false,
    },
  ];

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-[1200] md:hidden border-t border-[var(--border-strong)] bg-[var(--panel-bg)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      aria-label="Mobil alt navigasyon"
    >
      <div className="grid grid-cols-5 h-[56px] [@media(orientation:landscape)_and_(max-height:480px)]:h-[46px]">
        {items.map(({ key, label, Icon, active, onClick, badge, dot }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            aria-current={active ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] text-[10px] font-semibold cursor-pointer touch-manipulation transition-colors ${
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
            </span>
            <span className="leading-none">{label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
