/** Communication logs keep what is needed to resend a message. Passwords in it must not reach the screen. */
const PASSWORD_IN_TEXT = /(password\s*:(?:\s*<\/?[a-z]+[^>]*>)*\s*)(?!<)[^\s<]+/gi;

export const redactText = <T>(value: T): T =>
  (typeof value === 'string' ? value.replace(PASSWORD_IN_TEXT, '$1••••••') : value) as T;

const redactValue = (value: any): any => {
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, /password/i.test(key) ? '••••••' : redactValue(v)]));
  }
  return redactText(value);
};

export const redactLog = <T extends { content?: string | null; metadata?: unknown }>(log: T): T => ({
  ...log,
  ...(log.content !== undefined && { content: redactText(log.content) }),
  ...(log.metadata !== undefined && { metadata: redactValue(log.metadata) })
});
