import { sessionTtl } from "./decisions.js";

export interface Session {
  readonly user: string;
  readonly expiresAt: number;
}

export function login(user: string, now: number): Session {
  return { user, expiresAt: now + sessionTtl };
}

export function isActive(session: Session, now: number): boolean {
  return now < session.expiresAt;
}
