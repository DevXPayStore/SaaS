// Older installations stored JSON strings in the JSONB settings column.
export function readObjectSetting<T extends object>(value: unknown): Partial<T> | undefined {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Partial<T>;
}
