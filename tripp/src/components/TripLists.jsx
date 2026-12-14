import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { del, get, patch, post, put } from '../api/client.js';
import { t } from '../lib/i18n.js';

const outstandingDropId = 'outstanding-drop-zone';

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
              <button type="button" className="flex h-11 w-9 items-center justify-center text-secondary" disabled={busy} aria-label={t('trip.listItemDelete', { text: item.text })} onClick={() => onDelete(item)}><Trash2 size={16} aria-hidden="true" /></button>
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

export default function TripLists({ base, readOnly, onError }) {
  const [lists, setLists] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [listName, setListName] = useState('');
  const [renaming, setRenaming] = useState(false);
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
    try {
      const result = await action();
      after?.(result);
      await load();
    } catch (error) {
      if (active.current) onError(error.message);
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };

  const selected = lists?.find((list) => list.id === selectedId) ?? lists?.[0];
  const outstanding = selected?.items.filter((item) => !item.checked) ?? [];
  const completed = selected?.items.filter((item) => item.checked) ?? [];
  const select = (id) => {
    setSelectedId(id);
    setEditingItem(null);
    setRenaming(false);
    setItemText('');
  };
  const createList = (event) => {
    event.preventDefault();
    void mutate(() => post(`${base}/lists`, { name: listName }), (list) => {
      setSelectedId(list.id);
      setListName('');
      setCreating(false);
      setEditingItem(null);
      setItemText('');
    });
  };
  const renameList = (event) => {
    event.preventDefault();
    void mutate(() => patch(`${base}/lists/${selected.id}`, { name: listName }), () => {
      setRenaming(false);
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
      if (window.confirm(t('trip.listItemDeleteConfirm', { text: item.text }))) {
        void mutate(() => del(`${base}/lists/${selected.id}/items/${item.id}`), () => {
          if (editingItem?.id === item.id) { setEditingItem(null); setItemText(''); }
        });
      }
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
    <div className="flex flex-col gap-3">
      {readOnly && <p className="m-0 text-sm text-secondary">{t('trip.archivedNotice')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {lists.map((list) => (
          <button key={list.id} type="button" aria-pressed={selected?.id === list.id} onClick={() => select(list.id)}
            className={`min-h-11 max-w-full break-all rounded-full border px-4 text-sm font-semibold ${selected?.id === list.id ? 'trip-list-tab-selected' : 'border-[var(--border)] bg-[var(--surface)]'}`}>
            {list.name} {list.items.filter((item) => !item.checked).length}
          </button>
        ))}
        {!readOnly && <button type="button" className="flex h-11 w-11 items-center justify-center rounded-full border border-dashed border-[var(--accent)] text-[var(--accent)]" aria-label={t('trip.listNew')} onClick={() => { setCreating(true); setRenaming(false); setListName(''); }}><Plus size={20} aria-hidden="true" /></button>}
      </div>
      {creating && !readOnly && (
        <form className="card flex flex-wrap items-end gap-2 p-3" onSubmit={createList}>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">{t('trip.listName')}
            <input className="field" maxLength={64} required value={listName} placeholder={t('trip.listNamePlaceholder')} onChange={(event) => setListName(event.target.value)} />
          </label>
          <button type="submit" className="btn-primary" disabled={busy || !listName.trim()}>{t('trip.listCreate')}</button>
          <button type="button" className="btn-secondary" onClick={() => setCreating(false)}>{t('common.cancel')}</button>
        </form>
      )}
      {!selected && !creating && <p className="m-0 text-sm text-secondary">{t('trip.listsEmpty')}</p>}
      {selected && (
        <>
          {!readOnly && (
            <div className="flex justify-end">
              <button type="button" className="flex h-11 w-11 items-center justify-center text-secondary" disabled={busy} aria-label={t('trip.listRename', { name: selected.name })} onClick={() => { setCreating(false); setRenaming(true); setListName(selected.name); }}><Pencil size={17} aria-hidden="true" /></button>
              <button type="button" className="flex h-11 w-11 items-center justify-center text-secondary" disabled={busy} aria-label={t('trip.listDelete', { name: selected.name })} onClick={() => {
                if (window.confirm(t('trip.listDeleteConfirm', { name: selected.name }))) {
                  void mutate(() => del(`${base}/lists/${selected.id}`), () => { setSelectedId(null); setEditingItem(null); setRenaming(false); setItemText(''); });
                }
              }}><Trash2 size={17} aria-hidden="true" /></button>
            </div>
          )}
          {renaming && !readOnly && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={renameList}>
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">{t('trip.listName')}
                <input className="field" maxLength={64} required value={listName} onChange={(event) => setListName(event.target.value)} />
              </label>
              <button type="submit" className="btn-primary" disabled={busy || !listName.trim()}>{t('common.save')}</button>
              <button type="button" className="btn-secondary" onClick={() => setRenaming(false)}>{t('common.cancel')}</button>
            </form>
          )}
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
            {!readOnly && (
              <form className="flex gap-2" onSubmit={saveItem}>
                <label className="sr-only" htmlFor="trip-list-item">{t('trip.listItemText')}</label>
                <input id="trip-list-item" className="field min-w-0 flex-1" maxLength={64} required value={itemText} placeholder={t('trip.listItemPlaceholder')} onChange={(event) => setItemText(event.target.value)} />
                <button type="submit" className="btn-primary flex h-11 min-w-11 items-center justify-center" disabled={busy || !itemText.trim()} aria-label={editingItem ? t('common.save') : t('trip.listItemAdd')}>
                  {editingItem ? t('common.save') : <Plus size={20} aria-hidden="true" />}
                </button>
                {editingItem && <button type="button" className="btn-secondary" onClick={() => { setEditingItem(null); setItemText(''); }}>{t('common.cancel')}</button>}
              </form>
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
