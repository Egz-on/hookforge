import type { Transport } from "../transport";
import {
  toRegisterResult,
  toTokenPair,
  type RegisterResult,
  type TokenPair,
} from "../models";

/**
 * The public auth routes. These need no credential, so an `auth` resource works on a
 * client built without one — use it to obtain tokens, then build a JWT client. Auth
 * POSTs are never auto-retried.
 */
export class Auth {
  constructor(private readonly transport: Transport) {}

  async register(
    email: string,
    password: string,
    workspaceName: string,
  ): Promise<RegisterResult> {
    const response = await this.transport.send({
      method: "POST",
      path: "/auth/register",
      body: { email, password, workspace_name: workspaceName },
      idempotent: false,
    });
    return toRegisterResult(await response.json());
  }

  async login(email: string, password: string): Promise<TokenPair> {
    const response = await this.transport.send({
      method: "POST",
      path: "/auth/login",
      body: { email, password },
      idempotent: false,
    });
    return toTokenPair(await response.json());
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const response = await this.transport.send({
      method: "POST",
      path: "/auth/refresh",
      body: { refresh_token: refreshToken },
      idempotent: false,
    });
    return toTokenPair(await response.json());
  }

  async logout(refreshToken: string): Promise<void> {
    await this.transport.send({
      method: "POST",
      path: "/auth/logout",
      body: { refresh_token: refreshToken },
      idempotent: false,
    });
  }
}
