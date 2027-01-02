import {
  CandlestickChart,
  Layers,
  Terminal,
  BellRing,
  SlidersHorizontal,
} from 'lucide-react';
import { triggerHaptic } from '../lib/audioEngine';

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
      isCommand: false,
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
      isCommand: false,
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
      isCommand: true,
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
      isCommand: false,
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
      isCommand: false,
      layerVisible: undefined as boolean | undefined,
      ariaLabel: 'Ayarlar ve optimizasyon',
    },
  ];

  return (
    <nav
      className="mobile-bottom-nav fixed bottom-0 left-0 right-0 z-[1200] md:hidden border-t border-[var(--border-strong)]/80 bg-[var(--panel-bg)]/85 backdrop-blur-xl surface-bevel pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      aria-label="Mobil alt navigasyon"
    >
      <div className="mobile-bottom-nav-inner grid grid-cols-5 h-[58px] sm:h-[54px]">
        {items.map(({ key, label, Icon, active, onClick, badge, isCommand, layerVisible, ariaLabel }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              triggerHaptic(6);
              onClick();
            }}
            aria-label={ariaLabel}
            aria-current={active ? 'page' : undefined}
            className={`mobile-bottom-nav-btn relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-semibold cursor-pointer touch-manipulation transition-colors duration-150 ${
              active
                ? 'text-[var(--primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
            }`}
          >
            {active && (
              <span
                className="absolute top-0 left-4 right-4 h-[2px] rounded-b-full bg-[var(--primary)]"
                aria-hidden="true"
              />
            )}
            <span
              className={`relative inline-flex items-center justify-center rounded-full px-3 py-1 transition-colors duration-150 ${
                active
                  ? 'bg-[var(--primary-soft)]'
                  : isCommand && isRunning
                    ? 'bg-[var(--positive-soft)]/70 ring-1 ring-[var(--positive)]/40'
                    : isCommand
                      ? 'bg-[var(--panel-elevated)]/70 ring-1 ring-[var(--border-strong)]/70'
                      : ''
              } ${layerVisible === false ? 'opacity-45' : ''}`}
            >
              <Icon size={17} strokeWidth={active ? 2.2 : 1.8} />
              {badge > 0 && (
                <span className="absolute -top-1 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--primary)] text-[#090c10] text-[9px] font-mono-tabular font-bold flex items-center justify-center leading-none">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
              {isCommand && isRunning && badge === 0 && (
                <span
                  className="absolute -top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-[var(--positive)] anim-live-dot"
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
