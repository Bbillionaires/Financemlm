export type ActionState = { ok?: string; error?: string; fields?: Record<string, string>; data?: Record<string, unknown>; at: number };
export type FormAction = (prev: ActionState | null, data: FormData) => Promise<ActionState>;
