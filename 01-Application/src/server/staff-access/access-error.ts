import type { AccessErrorCode } from "@/staff-access/access-contract";

/** Safe stable code only; raw SQLite/native errors never cross this interface. */
export class AccessError extends Error {
  constructor(readonly code: AccessErrorCode) {
    super(code);
    this.name = "AccessError";
  }
}
