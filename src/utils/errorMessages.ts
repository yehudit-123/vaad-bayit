/**
 * Every error the user sees is a plain Hebrew sentence: never an HTTP status ("שגיאת שרת 400"),
 * an API path, an error code or a technical (English) exception text.
 */
const HEBREW = /[֐-׿]/;

const BY_STATUS: Record<number, string> = {
  400: 'הבקשה אינה תקינה. בדקו את הפרטים ונסו שוב.',
  401: 'פג תוקף ההתחברות. יש להתחבר מחדש למערכת.',
  403: 'אין לך הרשאה לבצע פעולה זו.',
  404: 'הפריט המבוקש לא נמצא.',
  409: 'הנתונים השתנו בינתיים. רעננו את הדף ונסו שוב.',
  413: 'הקובץ גדול מדי.',
  429: 'בוצעו יותר מדי בקשות בזמן קצר. נסו שוב בעוד מספר דקות.'
};

export const NETWORK_ERROR_MESSAGE = 'אין חיבור לשרת כרגע. בדקו את החיבור לאינטרנט ונסו שוב.';
export const SERVER_ERROR_MESSAGE = 'אירעה תקלה בשרת. נסו שוב בעוד רגע; אם הבעיה חוזרת, פנו למנהל המערכת.';

export function messageForStatus(status: number): string {
  return BY_STATUS[status] || (status >= 500 ? SERVER_ERROR_MESSAGE : 'הפעולה לא הושלמה. נסו שוב.');
}

/**
 * Keeps only the Hebrew sentence of a message: drops API paths, "HTTP 400" / "סטטוס 400" /
 * "שגיאת שרת 400 בפנייה ל-..." and a technical tail after a colon (e.g. ": Error: deadline exceeded").
 * Returns '' when no Hebrew text is left.
 */
export function plainHebrewText(raw: unknown): string {
  let text = String(raw ?? '').trim();
  if (!text) return '';
  text = text
    .replace(/שגיאת שרת\s*\(?\d{3}\)?\s*(בפנייה ל-\S+?)?:?\s*/g, '')
    .replace(/\s*\((?:קוד שגיאה\s*)?HTTP\s*\d{3}\)/gi, '')
    .replace(/\s*\(?\b(?:HTTP|סטטוס)\s*\d{3}\)?/gi, '')
    .replace(/\s*\(?\/api\/[^\s,)]*\)?/g, '');
  // A tail after ": " with no Hebrew letters is a technical exception text.
  const parts = text.split(/:\s+/);
  while (parts.length > 1 && !HEBREW.test(parts[parts.length - 1])) parts.pop();
  text = parts.join(': ').replace(/\s{2,}/g, ' ').replace(/[\s:,-]+$/, '').trim();
  return HEBREW.test(text) ? text : '';
}

/** The message for a failed API response (status + JSON body, if any). */
export function apiErrorMessage(status: number, body?: { error?: unknown; message?: unknown } | null): string {
  for (const candidate of [body?.error, body?.message]) {
    const text = plainHebrewText(candidate);
    if (text) return text;
  }
  return messageForStatus(status);
}

/** Any caught error as a plain Hebrew sentence, with a Hebrew fallback for technical errors. */
export function plainHebrewError(err: unknown, fallback: string): string {
  return plainHebrewText((err as any)?.message ?? err) || fallback;
}
