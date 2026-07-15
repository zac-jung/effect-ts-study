import { StorageError, TodoNotFoundError } from "../services/TodoRepository";
import { TodoImportReadError } from "../services/TodoImportReader";

export const renderKnownError = (error: unknown): string | undefined => {
  if (error instanceof TodoNotFoundError) {
    return error.message;
  } else if (error instanceof StorageError) {
    return error.message;
  } else if (error instanceof TodoImportReadError) {
    return error.message;
  }

  return undefined;
};
