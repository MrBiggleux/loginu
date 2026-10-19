import { ChevronRight, Filter, FilterX, ListCollapse, ListTree, Ungroup } from 'lucide-react';
import { useT } from '../i18n';
import { columnLabel } from '../lib/labels';
import { sourceColor } from '../lib/presets';
import { levelTone } from '../lib/rules';
import { formatCount, formatPercent } from '../lib/text';
import { SOURCE_COLUMN, type GroupInfo } from '../lib/types';
import { isGroupOpen, useViews, type ViewTab } from '../store/views';
import { Popover } from './Popover';
import { MenuItem } from './ui';

interface HeaderProps {
  tab: ViewTab;
  group: GroupInfo;
  open: boolean;
  top: number;
  selected: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onMenu: (e: React.MouseEvent) => void;
}

/** En-tête d'un groupe d'entrées : valeur, nombre d'évènements ; un clic le déplie. */
export function GroupHeaderRow({
  tab,
  group,
  open,
  top,
  selected,
  onSelect,
  onToggle,
  onMenu,
}: HeaderProps) {
  const t = useT();
  return (
    <div
      className={`row group-row${open ? ' open' : ''}${selected ? ' selected' : ''}`}
      style={{ top }}
      onMouseDown={onSelect}
      onClick={onToggle}
      onContextMenu={onMenu}
      title={t('grouping.hint')}
    >
      <ChevronRight size={14} className="chevron" />
      <GroupLabel tab={tab} group={group} />
      <span className="group-count">{formatCount(group.count)}</span>
      <span className="group-share">{formatPercent(group.count, tab.stats.matched)}</span>
    </div>
  );
}

/** Valeur du groupe, mise en forme comme dans la colonne (badge de niveau, source…). */
export function GroupLabel({ tab, group }: { tab: ViewTab; group: GroupInfo }) {
  const t = useT();
  const column = tab.grouping?.column ?? '';
  if (group.values > 1) {
    return (
      <span className="group-value muted">{t('grouping.others', { count: group.values })}</span>
    );
  }
  if (!group.value) {
    return <span className="group-value muted">{t('common.emptyValue')}</span>;
  }
  if (column === 'level') {
    return <span className={`level-badge ${levelTone(group.value) ?? ''}`}>{group.value}</span>;
  }
  if (column === SOURCE_COLUMN) {
    const index = tab.sources.findIndex((s) => s.name === group.value);
    return (
      <span className="group-value source-tag">
        <span className="dot" style={{ color: sourceColor(Math.max(0, index)) }} />
        <span>{group.value}</span>
      </span>
    );
  }
  return (
    <span className="group-value" title={group.value}>
      {group.value}
    </span>
  );
}

/** Menu contextuel d'un groupe : filtrer, déplier ou replier, ne plus grouper. */
export function GroupMenu({
  tab,
  group,
  anchor,
  onClose,
}: {
  tab: ViewTab;
  group: GroupInfo;
  anchor: { x: number; y: number };
  onClose: () => void;
}) {
  const t = useT();
  const { addFilters, toggleGroupFold, setAllGroupsOpen, setGrouping } = useViews.getState();
  const column = tab.grouping?.column ?? '';
  const single = group.values === 1;
  const short = group.value.split('\n')[0];
  const run = (action: () => void) => () => {
    action();
    onClose();
  };
  const filter = (op: 'equals' | 'notEquals') =>
    run(() =>
      addFilters(tab.id, [
        { column, op, value: group.value, values: [], caseSensitive: true, enabled: true },
      ]),
    );

  return (
    <Popover anchor={anchor} onClose={onClose} width={280}>
      <h4>{columnLabel(column, t)}</h4>
      <div className="menu">
        {single && (
          <>
            <MenuItem
              icon={<Filter size={13} />}
              label={t('table.filterOn', { value: short || t('common.emptyValue') })}
              onClick={filter('equals')}
            />
            <MenuItem
              icon={<FilterX size={13} />}
              label={t('table.exclude', { value: short || t('common.emptyValue') })}
              onClick={filter('notEquals')}
            />
          </>
        )}
        <button className="btn ghost small" onClick={run(() => toggleGroupFold(tab.id, group))}>
          <ChevronRight size={13} />{' '}
          {isGroupOpen(tab, group) ? t('grouping.collapse') : t('grouping.expand')}
        </button>
        <button className="btn ghost small" onClick={run(() => setAllGroupsOpen(tab.id, true))}>
          <ListTree size={13} /> {t('grouping.expandAll')}
        </button>
        <button className="btn ghost small" onClick={run(() => setAllGroupsOpen(tab.id, false))}>
          <ListCollapse size={13} /> {t('grouping.collapseAll')}
        </button>
        <button className="btn ghost small" onClick={run(() => void setGrouping(tab.id, null))}>
          <Ungroup size={13} /> {t('grouping.stop')}
        </button>
      </div>
    </Popover>
  );
}
