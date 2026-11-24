export class AppError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
    this.name = "AppError";
  }
}

export function normalizeError(error: unknown) {
  if (error instanceof AppError) return error;
  if (error instanceof Error && (error.name === "ValidationError" || error.name === " CastError")) {
    return new AppError(400, error.message);
  }
  if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
    return new AppError(409, "A record with these unique values already exists", error);
  }
  return error;
}
