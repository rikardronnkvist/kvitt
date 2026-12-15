import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronDown, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { del, get, patch, post, put } from '../api/client.js';
import { t } from '../lib/i18n.js';
import ErrorText from './ErrorText.jsx';
import ModalShell from './ModalShell.jsx';

const outstandingDropId = 'outstanding-drop-zone';
const listActionClass = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--accent)] text-[var(--accent)] disabled:opacity-40';

export function isReactivateDrop(items, draggedId, targetId) {
  const item = items.find((entry) => entry.id === draggedId);
  const target = items.find((entry) => entry.id === targetId);
  return Boolean(item?.checked && (targetId === outstandingDropId || (target && !target.checked)));
}

export function reorderListItems(items, draggedId, targetId) {
  const item = items.find((entry) => entry.id === draggedId);
  const target = items.find((entry) => entry.id === targetId);
  if (!item || !target || item.id === target.id || item.checked !== target.checked) return null;
  const group = items.filter((entry) => entry.checked === item.checked);
  const reordered = arrayMove(group, group.findIndex((entry) => entry.id === item.id), group.findIndex((entry) => entry.id === target.id));
  let index = 0;
  return items.map((entry) => (entry.checked === item.checked ? reordered[index++].id : entry.id));
}

export function ListItemRow({ item, readOnly, busy, onToggle, onEdit, onDelete, dragHandle }) {
  return (
    <div className="card flex min-w-0 items-center gap-2 p-2">
      {dragHandle}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 items-center gap-2">
          <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-6 w-6 shrink-0" checked={item.checked} disabled={readOnly || busy} onChange={(event) => onToggle(item, event.target.checked)} />
            <span className={`min-w-0 flex-1 break-words text-sm font-semibold ${item.checked ? 'text-secondary line-through' : ''}`}>{item.text}</span>
          </label>
          {!readOnly && (
            <div className="flex shrink-0">
              {!item.checked && <button type="button" className="flex h-11 w-9 items-center justify-center text-secondary" disabled={busy} aria-label={t('trip.listItemEdit', { text: item.text })} onClick={() => onEdit(item)}><Pencil size={16} aria-hidden="true" /></button>}
              <button type="button" className="flex h-11 w-9 items-center justify-center text-secondary" disabled={busy} aria-label={t('trip.listItemDelete', { text: item.text })} onClick={() => {
                if (item.checked || window.confirm(t('trip.listItemDeleteConfirm', { text: item.text }))) onDelete(item);
              }}><Trash2 size={16} aria-hidden="true" /></button>
            </div>
          )}
        </div>
        {item.checked && <span className="break-words text-right text-xs text-secondary">{item.checked_by?.full_name ?? t('trip.listItemUnknownPerson')}</span>}
      </div>
    </div>
  );
}

function SortableListItem({ item, readOnly, busy, ...props }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: readOnly || busy });
  const dragHandle = !readOnly && (
    <button ref={setActivatorNodeRef} type="button" disabled={busy} className="flex h-11 w-9 shrink-0 touch-none cursor-grab items-center justify-center text-secondary active:cursor-grabbing"
      {...attributes} {...listeners} aria-label={t('trip.listItemDragHandle', { text: item.text })}>
      <GripVertical size={18} aria-hidden="true" />
    </button>
  );
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : undefined, position: 'relative', zIndex: isDragging ? 1 : undefined }}>
      <ListItemRow item={item} readOnly={readOnly} busy={busy} dragHandle={dragHandle} {...props} />
    </li>
  );
}

function OutstandingDropZone() {
  const { setNodeRef, isOver } = useDroppable({ id: outstandingDropId });
  return (
    <div ref={setNodeRef} className={`rounded-lg border border-dashed p-3 text-center text-sm text-secondary ${isOver ? 'border-[var(--accent)]' : 'border-[var(--border)]'}`}>
      {t('trip.listReactivateDrop')}
    </div>
  );
}

export function TripListOptions({ lists, selectedId, readOnly, busy, onSelect, onRename, onDelete }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {lists.map((list) => (
        <li key={list.id} className="flex items-center gap-2">
          <button type="button" className={`min-h-11 min-w-0 flex-1 rounded-lg border px-3 py-2 text-left text-sm font-semibold ${selectedId === list.id ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)]'}`}
            aria-pressed={selectedId === list.id} disabled={busy} onClick={() => onSelect(list.id)}>
            <span className="break-words">{list.name}</span> ({list.items.filter((item) => !item.checked).length})
          </button>
          {!readOnly && (
            <>
              <button type="button" className={listActionClass} disabled={busy} aria-label={t('trip.listRename', { name: list.name })} onClick={() => onRename(list)}><Pencil size={20} aria-hidden="true" /></button>
              <button type="button" className={listActionClass} disabled={busy} aria-label={t('trip.listDelete', { name: list.name })} onClick={() => onDelete(list)}><Trash2 size={20} aria-hidden="true" /></button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function TripLists({ base, readOnly, onError, composerTarget }) {
  const [lists, setLists] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [listModalOpen, setListModalOpen] = useState(false);
  const [modalError, setModalError] = useState('');
  const [creating, setCreating] = useState(false);
  const [listName, setListName] = useState('');
  const [renamingId, setRenamingId] = useState(null);
  const [itemText, setItemText] = useState('');
  const [editingItem, setEditingItem] = useState(null);
  const [showDone, setShowDone] = useState(true);
  const [draggedId, setDraggedId] = useState(null);
  const active = useRef(false);
  const version = useRef(0);
  const locked = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const load = async () => {
    const requestVersion = ++version.current;
    try {
      const result = await get(`${base}/lists`);
      if (active.current && requestVersion === version.current) {
        setLists(result);
        setSelectedId((id) => result.some((list) => list.id === id) ? id : result[0]?.id ?? null);
        setLoadFailed(false);
      }
    } catch (error) {
      if (active.current && requestVersion === version.current) {
        setLoadFailed(true);
      }
      throw error;
    }
  };

  useEffect(() => {
    active.current = true;
    const refresh = () => {
      if (!locked.current && !document.hidden) {
        load().catch((error) => { if (active.current) onError(error.message); });
      }
    };
    load().catch((error) => { if (active.current) onError(error.message); });
    const timer = window.setInterval(refresh, 20_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active.current = false;
      version.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [base, onError]);

  const mutate = async (action, after) => {
    if (locked.current) return;
    locked.current = true;
    version.current += 1;
    setBusy(true);
    onError('');
    setModalError('');
    try {
      const result = await action();
      after?.(result);
      await load();
    } catch (error) {
      if (active.current) {
        onError(error.message);
        if (listModalOpen) setModalError(error.message);
      }
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };

  const selected = lists?.find((list) => list.id === selectedId) ?? lists?.[0];
  const renamingList = lists?.find((list) => list.id === renamingId);
  const outstanding = selected?.items.filter((item) => !item.checked) ?? [];
  const completed = selected?.items.filter((item) => item.checked) ?? [];
  const select = (id) => {
    setSelectedId(id);
    setEditingItem(null);
    setRenamingId(null);
    setCreating(false);
    setItemText('');
    setListModalOpen(false);
  };
  const createList = (event) => {
    event.preventDefault();
    void mutate(() => post(`${base}/lists`, { name: listName }), (list) => {
      setSelectedId(list.id);
      setListName('');
      setCreating(false);
      setEditingItem(null);
      setItemText('');
      setListModalOpen(false);
    });
  };
  const renameList = (event) => {
    event.preventDefault();
    void mutate(() => patch(`${base}/lists/${renamingList.id}`, { name: listName }), () => {
      setRenamingId(null);
      setListName('');
    });
  };
  const saveItem = (event) => {
    event.preventDefault();
    const path = `${base}/lists/${selected.id}/items`;
    void mutate(() => editingItem
      ? patch(`${path}/${editingItem.id}`, { text: itemText })
      : post(path, { text: itemText }), () => {
      setEditingItem(null);
      setItemText('');
    });
  };
  const itemProps = {
    readOnly, busy,
    onToggle: (item, checked) => void mutate(() => patch(`${base}/lists/${selected.id}/items/${item.id}`, { checked })),
    onEdit: (item) => { setEditingItem(item); setItemText(item.text); },
    onDelete: (item) => {
      void mutate(() => del(`${base}/lists/${selected.id}/items/${item.id}`), () => {
        if (editingItem?.id === item.id) { setEditingItem(null); setItemText(''); }
      });
    },
  };
  const reorder = ({ active: dragged, over }) => {
    setDraggedId(null);
    if (!over || dragged.id === over.id || busy) return;
    if (isReactivateDrop(selected.items, dragged.id, over.id)) {
      void mutate(() => patch(`${base}/lists/${selected.id}/items/${dragged.id}`, { checked: false }));
      return;
    }
    const itemIds = reorderListItems(selected.items, dragged.id, over.id);
    if (!itemIds) return;
    void mutate(async () => {
      try {
        await put(`${base}/lists/${selected.id}/items/order`, { item_ids: itemIds });
      } catch (error) {
        if (error.status === 409) await load();
        throw error;
      }
    });
  };

  if (!lists) return (
    <div className="flex items-center gap-3">
      {loadFailed
        ? <button type="button" className="btn-secondary" onClick={() => { onError(''); setLoadFailed(false); load().catch((error) => onError(error.message)); }}>{t('trip.listLoadRetry')}</button>
        : <p className="m-0 text-sm text-secondary">{t('common.loading')}</p>}
    </div>
  );

  return (
    <div className={`flex flex-col gap-3 ${selected && !readOnly ? 'trip-lists-with-composer' : ''}`}>
      {readOnly && <p className="m-0 text-sm text-secondary">{t('trip.archivedNotice')}</p>}
      <button type="button" className="field flex min-h-11 items-center justify-between gap-2 text-left" aria-haspopup="dialog" disabled={busy}
        onClick={() => { setModalError(''); setListModalOpen(true); }}>
        <span className="min-w-0 break-words"><span className="sr-only">{t('trip.listSelect')}: </span>{selected ? `${selected.name} (${outstanding.length})` : t('trip.listSelect')}</span>
        <ChevronDown size={20} className="shrink-0" aria-hidden="true" />
      </button>
      {listModalOpen && (
        <ModalShell title={t('trip.listSelect')} onClose={() => { setListModalOpen(false); setCreating(false); setRenamingId(null); }}>
          <div className="flex flex-col gap-3">
            <ErrorText message={modalError} />
            <TripListOptions lists={lists} selectedId={selected?.id} readOnly={readOnly} busy={busy} onSelect={select}
              onRename={(list) => { setCreating(false); setRenamingId(list.id); setListName(list.name); }}
              onDelete={(list) => {
                if (window.confirm(t('trip.listDeleteConfirm', { name: list.name }))) {
                  void mutate(() => del(`${base}/lists/${list.id}`), () => {
                    if (selected?.id === list.id) { setSelectedId(null); setEditingItem(null); setItemText(''); }
                    if (renamingId === list.id) setRenamingId(null);
                  });
                }
              }} />
            {!lists.length && <p className="m-0 text-sm text-secondary">{t('trip.listsEmpty')}</p>}
            {!readOnly && !creating && <button type="button" className="btn-secondary flex items-center justify-center gap-2" disabled={busy} onClick={() => { setCreating(true); setRenamingId(null); setListName(''); }}><Plus size={20} aria-hidden="true" />{t('trip.listNew')}</button>}
            {creating && !readOnly && (
              <form className="flex flex-wrap items-end gap-2" onSubmit={createList}>
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">{t('trip.listName')}
                  <input className="field" maxLength={64} required value={listName} placeholder={t('trip.listNamePlaceholder')} onChange={(event) => setListName(event.target.value)} />
                </label>
                <button type="submit" className="btn-primary" disabled={busy || !listName.trim()}>{t('trip.listCreate')}</button>
                <button type="button" className="btn-secondary" onClick={() => setCreating(false)}>{t('common.cancel')}</button>
              </form>
            )}
            {renamingList && !readOnly && (
              <form className="flex flex-wrap items-end gap-2" onSubmit={renameList}>
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">{t('trip.listName')}
                  <input className="field" maxLength={64} required value={listName} onChange={(event) => setListName(event.target.value)} />
                </label>
                <button type="submit" className="btn-primary" disabled={busy || !listName.trim()}>{t('common.save')}</button>
                <button type="button" className="btn-secondary" onClick={() => setRenamingId(null)}>{t('common.cancel')}</button>
              </form>
            )}
          </div>
        </ModalShell>
      )}
      {selected && (
        <>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={({ active: dragged }) => setDraggedId(dragged.id)} onDragCancel={() => setDraggedId(null)} onDragEnd={reorder} accessibility={{
            screenReaderInstructions: { draggable: t('trip.listDragInstructions') },
            announcements: {
              onDragStart: ({ active: dragged }) => t('trip.listDragStarted', { text: selected.items.find((item) => item.id === dragged.id)?.text }),
              onDragOver: ({ active: dragged, over }) => {
                const item = selected.items.find((entry) => entry.id === dragged.id);
                const target = selected.items.find((entry) => entry.id === over?.id);
                if (isReactivateDrop(selected.items, dragged.id, over?.id)) return t('trip.listDragReactivate', { text: item.text });
                return over && (dragged.id === over.id || reorderListItems(selected.items, dragged.id, over.id)) ? t('trip.listDragOver', { text: item?.text, target: target?.text }) : t('trip.listDragOutside');
              },
              onDragEnd: ({ active: dragged, over }) => {
                const item = selected.items.find((entry) => entry.id === dragged.id);
                return over && (reorderListItems(selected.items, dragged.id, over.id) || isReactivateDrop(selected.items, dragged.id, over.id)) ? t('trip.listDragDropped', { text: item?.text }) : t('trip.listDragCancelled');
              },
              onDragCancel: () => t('trip.listDragCancelled'),
            },
          }}>
            <SortableContext items={outstanding.map((item) => item.id)} strategy={verticalListSortingStrategy}>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {outstanding.map((item) => <SortableListItem key={item.id} item={item} {...itemProps} />)}
              </ul>
            </SortableContext>
            {selected.items.find((item) => item.id === draggedId)?.checked && <OutstandingDropZone />}
            {!readOnly && composerTarget && createPortal(
              <form className="trip-list-composer" onSubmit={saveItem}>
                <label className="sr-only" htmlFor="trip-list-item">{t('trip.listItemText')}</label>
                <input id="trip-list-item" className="field min-w-0 flex-1" maxLength={64} required value={itemText} placeholder={t('trip.listItemPlaceholder')} onChange={(event) => setItemText(event.target.value)} />
                <button type="submit" className="btn-primary flex h-11 min-w-11 items-center justify-center" disabled={busy || !itemText.trim()} aria-label={editingItem ? t('common.save') : t('trip.listItemAdd')}>
                  {editingItem ? t('common.save') : <Plus size={20} aria-hidden="true" />}
                </button>
                {editingItem && <button type="button" className="btn-secondary" onClick={() => { setEditingItem(null); setItemText(''); }}>{t('common.cancel')}</button>}
              </form>,
              composerTarget,
            )}
            {completed.length > 0 && (
              <>
                <button type="button" className="self-start py-2 text-sm font-semibold text-secondary" aria-expanded={showDone} onClick={() => setShowDone((value) => !value)}>
                  {t(showDone ? 'trip.listHideDone' : 'trip.listShowDone', { count: completed.length })}
                </button>
                {showDone && <SortableContext items={completed.map((item) => item.id)} strategy={verticalListSortingStrategy}>
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">{completed.map((item) => <SortableListItem key={item.id} item={item} {...itemProps} />)}</ul>
                </SortableContext>}
              </>
            )}
          </DndContext>
        </>
      )}
    </div>
  );
}
