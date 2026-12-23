/** An error whose message is safe to show to the person who triggered it. */
export class AppError extends Error {
  constructor(message: string, readonly code: string = "BAD_REQUEST", readonly status: number = 400) {
    super(message);
    this.name = "AppError";
  }
}
export const forbidden = (message = "You do not have access to this.") => new AppError(message, "FORBIDDEN", 403);
/** Used for records outside the caller's scope as well, so that ids cannot be probed. */
export const notFound = (what = "Record") => new AppError(`${what} not found.`, "NOT_FOUND", 404);
export const conflict = (message: string, code = "CONFLICT") => new AppError(message, code, 409);
export const blocked = (message: string, code = "BLOCKED") => new AppError(message, code, 422);
