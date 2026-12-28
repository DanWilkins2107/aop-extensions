/** A request the extension refuses, answered in AOP's own error shape. */
export class Refusal extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: "bad_request" | "path_not_allowed" | "not_found" | "refused",
    message: string,
  ) {
    super(message);
  }
}

export const refused = (message: string) => new Refusal(409, "refused", message);
