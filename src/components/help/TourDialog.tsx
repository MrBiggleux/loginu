import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  Database,
  FolderOpen,
  LayoutPanelLeft,
  PartyPopper,
  Plug,
  Radio,
  Search,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { fill, helpContent, type TourAction, type TourStep } from '../../help';
import { defaultSort, isTimeSort } from '../../lib/sort';
import { openFiles, openFolder } from '../../store/actions';
import { useDotnet } from '../../store/dotnet';
import { useHelp } from '../../store/help';
import { useOnboarding } from '../../store/onboarding';
import { useSettings } from '../../store/settings';
import { useViews } from '../../store/views';
import { Switch } from '../ui';
import { Inline } from './HelpDialog';
import { useHelpValues } from './helpValues';

const ICONS: Record<TourStep['icon'], LucideIcon> = {
  welcome: Sparkles,
  open: FolderOpen,
  live: Radio,
  search: Search,
  sort: ArrowDownWideNarrow,
  panels: LayoutPanelLeft,
  sql: Database,
  integrate: Plug,
  done: PartyPopper,
};

/**
 * Prise en main rapide : les fonctions principales en quelques étapes, avec des actions
 * directes (ouvrir des fichiers, plus récents en haut…). Affichée après l'installation,
 * et depuis l'aide (sujet « Prise en main »). ← → pour naviguer, Échap pour fermer.
 */
export function TourDialog() {
  const language = useSettings((s) => s.language);
  const { tour } = helpContent(language);
  const values = useHelpValues();
  const close = useOnboarding((s) => s.closeTour);
  const [index, setIndex] = useState(0);
  // Sens de la dernière navigation : l'étape glisse depuis la droite ou la gauche.
  const [direction, setDirection] = useState<'forward' | 'back'>('forward');
  const next = useRef<HTMLButtonElement>(null);
  const step = tour.steps[index];
  const last = index === tour.steps.length - 1;
  const Icon = ICONS[step.icon];

  const go = (target: number) => {
    if (target < 0 || target >= tour.steps.length || target === index) return;
    setDirection(target > index ? 'forward' : 'back');
    setIndex(target);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    next.current?.focus();
  }, [index]);

  const text = (value: string) => (
    <Inline
      text={fill(value, values)}
      onLink={(topic) => {
        close();
        useHelp.getState().show(topic);
      }}
    />
  );

  return (
    <>
      <div className="tour-backdrop" onClick={close} />
      <div className="tour" role="dialog" aria-modal aria-label={tour.title}>
        <header className="tour-head">
          <span className="tour-title">
            <Sparkles size={13} /> {tour.title}
          </span>
          <span className="tour-count">
            {fill(tour.step, values)
              .replace('{current}', String(index + 1))
              .replace('{total}', String(tour.steps.length))}
          </span>
          <button className="icon-btn" onClick={close} aria-label={tour.skip}>
            <X size={15} />
          </button>
        </header>
        <div className="tour-progress" aria-hidden>
          <span style={{ width: `${((index + 1) / tour.steps.length) * 100}%` }} />
        </div>
        {/* Clé = étape : l'animation d'entrée rejoue à chaque changement. */}
        <div className={`tour-step ${direction}`} key={index}>
          <div className={`tour-art art-${step.icon}`}>
            <Icon size={34} strokeWidth={1.6} />
          </div>
          <h2>{step.title}</h2>
          <p>{text(step.text)}</p>
          {step.points && (
            <ul>
              {step.points.map((point, i) => (
                <li key={i} style={{ animationDelay: `${120 + i * 70}ms` }}>
                  {text(point)}
                </li>
              ))}
            </ul>
          )}
          {step.actions && (
            <div className="tour-actions">
              {step.actions.map((a) => (
                <TourActionButton key={a.action} action={a.action} label={a.label} />
              ))}
            </div>
          )}
        </div>
        <footer className="tour-foot">
          <nav className="tour-dots">
            {tour.steps.map((s, i) => (
              <button
                key={i}
                className={`tour-dot${i === index ? ' active' : ''}${i < index ? ' done' : ''}`}
                aria-label={s.title}
                aria-current={i === index ? 'step' : undefined}
                onClick={() => go(i)}
              />
            ))}
          </nav>
          <div className="spacer" />
          {!last && (
            <button className="btn ghost" onClick={close}>
              {tour.skip}
            </button>
          )}
          {index > 0 && (
            <button className="btn" onClick={() => go(index - 1)}>
              <ArrowLeft size={14} /> {tour.previous}
            </button>
          )}
          <button
            ref={next}
            className="btn primary"
            onClick={() => (last ? close() : go(index + 1))}
          >
            {last ? tour.finish : tour.next}
            {!last && <ArrowRight size={14} />}
          </button>
        </footer>
      </div>
    </>
  );
}

function TourActionButton({ action, label }: { action: TourAction; label: string }) {
  const newestFirst = useSettings((s) => s.newestFirst);
  const close = useOnboarding((s) => s.closeTour);

  if (action === 'newestFirst') {
    return (
      <label className="tour-switch">
        <Switch on={newestFirst} onChange={setNewestFirst} label={label} />
        <span>{label}</span>
      </label>
    );
  }
  const run = () => {
    switch (action) {
      case 'open':
        return void openFiles();
      case 'openFolder':
        return void openFolder();
      case 'dotnet':
        close();
        return useDotnet.getState().show('launch');
      case 'help':
        close();
        return useHelp.getState().show('start');
      case 'releases':
        close();
        return useHelp.getState().show('releases');
    }
  };
  return (
    <button className="btn" onClick={run}>
      {label}
    </button>
  );
}

/**
 * Réglage « plus récents en haut », appliqué aussi aux onglets ouverts qui suivent encore
 * l'ordre chronologique par défaut (un tri choisi à la main est gardé).
 */
function setNewestFirst(on: boolean) {
  useSettings.getState().set({ newestFirst: on });
  const { tabs, setSort } = useViews.getState();
  for (const tab of tabs) {
    if (isTimeSort(tab.query.sort) && tab.sources.length > 0) void setSort(tab.id, defaultSort(on));
  }
}
