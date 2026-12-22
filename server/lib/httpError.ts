/** An error with an HTTP status and a plain Hebrew message for the user (SPEC A11). */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
