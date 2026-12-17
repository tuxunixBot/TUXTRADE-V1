import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  ListChecks,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  createTask,
  createTaskList,
  deleteTask,
  listTaskLists,
  listTasks,
  PROP_PREFLIGHT_TEMPLATE,
  updateTask,
  type GoogleTaskItem,
  type GoogleTaskList,
} from '../services/googleTasks';
import { GoogleSignInButton } from './GoogleSignInButton';

interface PendingConfirmation {
  title: string;
  description: string;
  itemsPreview?: string[];
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void>;
}

interface GoogleTasksDrawerProps {
  open: boolean;
  onClose: () => void;
  user: User | null;
  accessToken: string | null;
  onSignIn: () => Promise<void>;
  isSigningIn: boolean;
  activeSetupSummary: string;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn' | 'error') => void;
}

export function GoogleTasksDrawer({
  open,
  onClose,
  user,
  accessToken,
  onSignIn,
  isSigningIn,
  activeSetupSummary,
  onNotify,
}: GoogleTasksDrawerProps) {
  const [lists, setLists] = useState<GoogleTaskList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>('');
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskNotes, setNewTaskNotes] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newListName, setNewListName] = useState('');
  const [showNewListRow, setShowNewListRow] = useState(false);

  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const refreshListsAndTasks = useCallback(
    async (overrideListId?: string) => {
      if (!accessToken) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const fetchedLists = await listTaskLists(accessToken);
        setLists(fetchedLists);
        const targetListId =
          overrideListId && fetchedLists.some((l) => l.id === overrideListId)
            ? overrideListId
            : selectedListId && fetchedLists.some((l) => l.id === selectedListId)
            ? selectedListId
            : fetchedLists[0]?.id || '';
        setSelectedListId(targetListId);
        if (targetListId) {
          const fetchedTasks = await listTasks(accessToken, targetListId);
          setTasks(fetchedTasks);
        } else {
          setTasks([]);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load Google Tasks';
        setErrorMsg(msg);
      } finally {
        setLoading(false);
      }
    },
    [accessToken, selectedListId]
  );

  useEffect(() => {
    if (open && accessToken) {
      void refreshListsAndTasks();
    }
  }, [open, accessToken, refreshListsAndTasks]);

  const handleSelectList = async (listId: string) => {
    setSelectedListId(listId);
    if (!accessToken || !listId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const fetched = await listTasks(accessToken, listId);
      setTasks(fetched);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load tasks');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmExecute = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      await pendingConfirm.run();
      setPendingConfirm(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Tasks update failed';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setConfirmBusy(false);
    }
  };

  const requestCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !selectedListId || !newTaskTitle.trim()) return;
    const title = newTaskTitle.trim();
    const notes = newTaskNotes.trim();
    const dueDate = newTaskDue.trim();
    const listTitle = lists.find((l) => l.id === selectedListId)?.title || 'selected list';

    setPendingConfirm({
      title: 'Create Google Task?',
      description: `Add "${title}" to your Google Tasks list "${listTitle}".`,
      confirmLabel: 'Create Task',
      run: async () => {
        await createTask(accessToken, selectedListId, { title, notes, dueDate });
        setNewTaskTitle('');
        setNewTaskNotes('');
        setNewTaskDue('');
        await handleSelectList(selectedListId);
        onNotify(`Added task "${title}" to Google Tasks`, 'success');
      },
    });
  };

  const requestCreateList = () => {
    if (!accessToken || !newListName.trim()) return;
    const title = newListName.trim();
    setPendingConfirm({
      title: 'Create Google Task List?',
      description: `Create a new Google Tasks list named "${title}".`,
      confirmLabel: 'Create List',
      run: async () => {
        const created = await createTaskList(accessToken, title);
        setNewListName('');
        setShowNewListRow(false);
        await refreshListsAndTasks(created.id);
        onNotify(`Created task list "${created.title}"`, 'success');
      },
    });
  };

  const requestToggleStatus = (task: GoogleTaskItem) => {
    if (!accessToken || !selectedListId) return;
    const nextStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    setPendingConfirm({
      title: nextStatus === 'completed' ? 'Complete Task?' : 'Reopen Task?',
      description: `Mark "${task.title}" as ${
        nextStatus === 'completed' ? 'completed' : 'active'
      } in Google Tasks.`,
      confirmLabel: nextStatus === 'completed' ? 'Mark Complete' : 'Reopen Task',
      run: async () => {
        await updateTask(accessToken, selectedListId, task.id, { status: nextStatus });
        await handleSelectList(selectedListId);
      },
    });
  };

  const requestSaveEdit = (task: GoogleTaskItem) => {
    if (!accessToken || !selectedListId || !editTitle.trim()) return;
    const nextTitle = editTitle.trim();
    const nextNotes = editNotes.trim();
    setPendingConfirm({
      title: 'Update Google Task?',
      description: `Overwrite "${task.title}" with your updated title and notes.`,
      confirmLabel: 'Save Update',
      run: async () => {
        await updateTask(accessToken, selectedListId, task.id, {
          title: nextTitle,
          notes: nextNotes,
        });
        setEditingTaskId(null);
        await handleSelectList(selectedListId);
        onNotify('Updated task in Google Tasks', 'success');
      },
    });
  };

  const requestDeleteTask = (task: GoogleTaskItem) => {
    if (!accessToken || !selectedListId) return;
    setPendingConfirm({
      title: 'Delete Google Task?',
      description: `Permanently delete "${task.title}" from Google Tasks? This action cannot be undone.`,
      confirmLabel: 'Delete Task',
      danger: true,
      run: async () => {
        await deleteTask(accessToken, selectedListId, task.id);
        await handleSelectList(selectedListId);
        onNotify(`Deleted "${task.title}"`, 'info');
      },
    });
  };

  const requestPushPreflight = () => {
    if (!accessToken || !selectedListId) return;
    const listTitle = lists.find((l) => l.id === selectedListId)?.title || 'selected list';
    setPendingConfirm({
      title: 'Add 4 Pre-Flight Checklist Tasks?',
      description: `Insert ${PROP_PREFLIGHT_TEMPLATE.length} pre-session trading tasks into "${listTitle}".`,
      itemsPreview: PROP_PREFLIGHT_TEMPLATE.map((t) => t.title),
      confirmLabel: 'Add 4 Tasks',
      run: async () => {
        for (const item of PROP_PREFLIGHT_TEMPLATE) {
          await createTask(accessToken, selectedListId, item);
        }
        await handleSelectList(selectedListId);
        onNotify('Added 4 Prop Pre-Flight tasks to Google Tasks', 'success');
      },
    });
  };

  const requestPushActiveSetup = () => {
    if (!accessToken || !selectedListId) return;
    const listTitle = lists.find((l) => l.id === selectedListId)?.title || 'selected list';
    const taskTitle = `Trade Check: ${activeSetupSummary}`;
    setPendingConfirm({
      title: 'Add Active Setup Reminder?',
      description: `Create a Google Task in "${listTitle}" for your current terminal setup.`,
      itemsPreview: [taskTitle],
      confirmLabel: 'Add Setup Task',
      run: async () => {
        await createTask(accessToken, selectedListId, {
          title: taskTitle,
          notes: 'Created from TuxTrade active strategy parameters.',
        });
        await handleSelectList(selectedListId);
        onNotify('Added active setup check to Google Tasks', 'success');
      },
    });
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#05080e]/75 backdrop-blur-xs">
      <div className="w-full max-w-md bg-[#0b0f18] border-l border-[#2a3547] h-full flex flex-col shadow-2xl">
        <div className="px-4 py-3 bg-[#10151f] border-b border-[#1b2434] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ListChecks className="w-4 h-4 text-[#84ceff]" />
            <h2 className="font-display text-sm font-bold text-slate-100">
              Trade Checklists (Google Tasks)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Tasks drawer"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-[#1b2434] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!user || !accessToken ? (
            <div className="bg-[#070a11] border border-[#1b2434] rounded-xl p-5 space-y-3 text-center">
              <p className="text-xs text-slate-300 leading-relaxed">
                {user
                  ? 'Reconnect Google to grant fresh access to your Google Tasks trading checklists.'
                  : 'Sign in with Google to view, check off, and manage your pre-session trading checklists in Google Tasks.'}
              </p>
              <div className="flex justify-center">
                <GoogleSignInButton
                  onClick={() => void onSignIn()}
                  disabled={isSigningIn}
                  label={user ? 'Reconnect Google Tasks' : 'Sign in with Google'}
                />
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <select
                    value={selectedListId}
                    onChange={(e) => void handleSelectList(e.target.value)}
                    aria-label="Select Google Tasks list"
                    className="flex-1 bg-[#070a11] border border-[#2a3547] rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-[#5d94e8]"
                  >
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void refreshListsAndTasks()}
                    disabled={loading}
                    title="Refresh Google Tasks"
                    className="p-2 rounded-lg bg-[#070a11] border border-[#2a3547] text-slate-300 hover:text-[#84ceff] hover:border-[#5d94e8] cursor-pointer transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewListRow((v) => !v)}
                    title="Create new list"
                    className="px-2.5 py-2 rounded-lg bg-[#070a11] border border-[#2a3547] text-xs font-semibold text-slate-200 hover:border-[#5d94e8] hover:text-[#84ceff] cursor-pointer transition-colors"
                  >
                    + List
                  </button>
                </div>

                {showNewListRow && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newListName}
                      onChange={(e) => setNewListName(e.target.value)}
                      placeholder="e.g. TuxTrade Pre-Flight"
                      maxLength={120}
                      className="flex-1 bg-[#070a11] border border-[#2a3547] rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-[#5d94e8]"
                    />
                    <button
                      type="button"
                      onClick={requestCreateList}
                      disabled={!newListName.trim()}
                      className="px-3 py-1.5 rounded-lg bg-[#5d94e8] hover:bg-[#74a6f2] disabled:opacity-50 text-xs font-bold text-[#05080e] cursor-pointer transition-colors"
                    >
                      Add
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={requestPushPreflight}
                    disabled={!selectedListId}
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#4fdf8f]/15 border border-[#4fdf8f]/40 text-[#4fdf8f] hover:bg-[#4fdf8f]/25 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    + Prop Pre-Flight (4)
                  </button>
                  <button
                    type="button"
                    onClick={requestPushActiveSetup}
                    disabled={!selectedListId}
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#5d94e8]/15 border border-[#5d94e8]/40 text-[#84ceff] hover:bg-[#5d94e8]/25 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    + Active Setup Task
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="px-3 py-2 rounded-lg bg-[#e5404a]/10 border border-[#e5404a]/35 text-xs text-rose-300">
                  {errorMsg}
                </div>
              )}

              <form
                onSubmit={requestCreateTask}
                className="bg-[#070a11] border border-[#1b2434] rounded-xl p-3 space-y-2"
              >
                <div className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">
                  New Checklist Task
                </div>
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="e.g. Check XAUUSD Daily FVG before 8:30 NY"
                  maxLength={200}
                  className="w-full bg-[#0b0f18] border border-[#2a3547] rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-[#5d94e8]"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newTaskNotes}
                    onChange={(e) => setNewTaskNotes(e.target.value)}
                    placeholder="Notes (optional)"
                    maxLength={400}
                    className="flex-1 bg-[#0b0f18] border border-[#2a3547] rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-[#5d94e8]"
                  />
                  <input
                    type="date"
                    value={newTaskDue}
                    onChange={(e) => setNewTaskDue(e.target.value)}
                    aria-label="Due date"
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2 py-1.5 text-xs font-mono-num text-slate-200 focus:outline-none focus:border-[#5d94e8]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!newTaskTitle.trim() || !selectedListId}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#5d94e8] hover:bg-[#74a6f2] disabled:opacity-50 text-xs font-bold text-[#05080e] cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Task
                </button>
              </form>

              <div className="space-y-2">
                {loading && tasks.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">
                    Loading Google Tasks...
                  </p>
                ) : tasks.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">
                    No tasks in this list yet.
                  </p>
                ) : (
                  tasks.map((t) => {
                    const isDone = t.status === 'completed';
                    const isEditing = editingTaskId === t.id;
                    return (
                      <div
                        key={t.id}
                        className="bg-[#070a11] border border-[#1b2434] rounded-xl p-3 space-y-2"
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              maxLength={200}
                              className="w-full bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                            />
                            <input
                              type="text"
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              placeholder="Notes"
                              maxLength={400}
                              className="w-full bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingTaskId(null)}
                                className="px-2.5 py-1 rounded text-xs text-slate-400 hover:text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => requestSaveEdit(t)}
                                className="px-3 py-1 rounded bg-[#5d94e8] hover:bg-[#74a6f2] text-xs font-bold text-[#05080e] cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() => requestToggleStatus(t)}
                              aria-label={
                                isDone ? `Reopen ${t.title}` : `Complete ${t.title}`
                              }
                              className="mt-0.5 text-slate-400 hover:text-[#4fdf8f] cursor-pointer shrink-0 transition-colors"
                            >
                              {isDone ? (
                                <CheckCircle2 className="w-4 h-4 text-[#4fdf8f]" />
                              ) : (
                                <Circle className="w-4 h-4" />
                              )}
                            </button>
                            <div className="flex-1 min-w-0">
                              <div
                                className={`text-xs font-medium break-words ${
                                  isDone
                                    ? 'line-through text-slate-500'
                                    : 'text-slate-100'
                                }`}
                              >
                                {t.title}
                              </div>
                              {t.notes && (
                                <p className="text-[11px] text-slate-400 mt-0.5 break-words">
                                  {t.notes}
                                </p>
                              )}
                              {t.due && (
                                <span className="inline-block text-[10px] font-mono-num tabular-nums text-[#dd9138] mt-1">
                                  Due {t.due.slice(0, 10)}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTaskId(t.id);
                                  setEditTitle(t.title);
                                  setEditNotes(t.notes || '');
                                }}
                                aria-label={`Edit ${t.title}`}
                                className="p-1 text-slate-400 hover:text-[#84ceff] cursor-pointer transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => requestDeleteTask(t)}
                                aria-label={`Delete ${t.title}`}
                                className="p-1 text-slate-400 hover:text-[#e5404a] cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {pendingConfirm && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-[#05080e]/80 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gtasks-confirm-title"
        >
          <div className="max-w-sm w-full bg-[#0b0f18] border border-[#2a3547] rounded-xl p-5 space-y-4 shadow-2xl">
            <h3
              id="gtasks-confirm-title"
              className="font-display text-sm font-bold text-slate-100"
            >
              {pendingConfirm.title}
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              {pendingConfirm.description}
            </p>
            {pendingConfirm.itemsPreview && pendingConfirm.itemsPreview.length > 0 && (
              <ul className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5 space-y-1 text-[11px] text-slate-300 list-disc pl-6">
                {pendingConfirm.itemsPreview.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setPendingConfirm(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => void handleConfirmExecute()}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50 transition-colors ${
                  pendingConfirm.danger
                    ? 'bg-[#e5404a] hover:bg-[#ef5a63] text-white'
                    : 'bg-[#5d94e8] hover:bg-[#74a6f2] text-[#05080e]'
                }`}
              >
                {confirmBusy ? 'Working...' : pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
