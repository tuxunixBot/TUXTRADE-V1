export interface GoogleTaskList {
  id: string;
  title: string;
  updated?: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  updated?: string;
  completed?: string;
}

const TASKS_BASE = 'https://tasks.googleapis.com/tasks/v1';

async function tasksFetch<T>(
  accessToken: string,
  url: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errMsg =
      (json as { error?: { message?: string } } | null)?.error?.message ||
      `Google Tasks request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return json as T;
}

export async function listTaskLists(accessToken: string): Promise<GoogleTaskList[]> {
  const data = await tasksFetch<{ items?: GoogleTaskList[] }>(
    accessToken,
    `${TASKS_BASE}/users/@me/lists?maxResults=50`
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function createTaskList(
  accessToken: string,
  title: string
): Promise<GoogleTaskList> {
  return tasksFetch<GoogleTaskList>(accessToken, `${TASKS_BASE}/users/@me/lists`, {
    method: 'POST',
    body: JSON.stringify({ title: title.trim().slice(0, 120) }),
  });
}

export async function listTasks(
  accessToken: string,
  taskListId: string
): Promise<GoogleTaskItem[]> {
  const data = await tasksFetch<{ items?: GoogleTaskItem[] }>(
    accessToken,
    `${TASKS_BASE}/lists/${encodeURIComponent(
      taskListId
    )}/tasks?showCompleted=true&showHidden=false&maxResults=100`
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function createTask(
  accessToken: string,
  taskListId: string,
  input: { title: string; notes?: string; dueDate?: string }
): Promise<GoogleTaskItem> {
  const body: Record<string, string> = {
    title: input.title.trim().slice(0, 200),
  };
  if (input.notes?.trim()) {
    body.notes = input.notes.trim().slice(0, 1000);
  }
  if (input.dueDate?.trim()) {
    body.due = new Date(`${input.dueDate.trim()}T12:00:00.000Z`).toISOString();
  }
  return tasksFetch<GoogleTaskItem>(
    accessToken,
    `${TASKS_BASE}/lists/${encodeURIComponent(taskListId)}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
}

export async function updateTask(
  accessToken: string,
  taskListId: string,
  taskId: string,
  patch: {
    title?: string;
    notes?: string;
    status?: 'needsAction' | 'completed';
    dueDate?: string;
  }
): Promise<GoogleTaskItem> {
  const body: Record<string, unknown> = {};
  if (patch.title !== undefined) body.title = patch.title.trim().slice(0, 200);
  if (patch.notes !== undefined) body.notes = patch.notes.trim().slice(0, 1000);
  if (patch.status !== undefined) {
    body.status = patch.status;
    if (patch.status === 'needsAction') {
      body.completed = null;
    }
  }
  if (patch.dueDate !== undefined) {
    body.due = patch.dueDate.trim()
      ? new Date(`${patch.dueDate.trim()}T12:00:00.000Z`).toISOString()
      : null;
  }
  return tasksFetch<GoogleTaskItem>(
    accessToken,
    `${TASKS_BASE}/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(
      taskId
    )}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
}

export async function deleteTask(
  accessToken: string,
  taskListId: string,
  taskId: string
): Promise<void> {
  await tasksFetch<void>(
    accessToken,
    `${TASKS_BASE}/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(
      taskId
    )}`,
    {
      method: 'DELETE',
    }
  );
}

export const PROP_PREFLIGHT_TEMPLATE: Array<{ title: string; notes: string }> = [
  {
    title: 'Verify HTF Daily & 4H Bias before London/NY Killzone',
    notes: 'TuxTrade Rule 1: Confirm Daily -> 4H -> 1H alignment before taking 5m/15m entries.',
  },
  {
    title: 'Cap risk per trade at <= 1.0% & position notional <= 25%',
    notes: 'TuxTrade Rule 2: Never move SL closer solely to size up a position.',
  },
  {
    title: 'Verify remaining Daily Loss Buffer before placing trade',
    notes: 'Check prop daily drawdown limit and lock out before approaching daily breach.',
  },
  {
    title: 'Log exit plan (structure SL, 50% @ 1.5R partial, invalidation)',
    notes: 'TuxTrade Rule 3: Define full exit & invalidation prior to entry.',
  },
];
