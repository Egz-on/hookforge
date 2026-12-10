import type { Transport } from "../transport";
import {
  toApiKeyCreated,
  toApiKeyList,
  type ApiKey,
  type ApiKeyCreated,
} from "../models";

export interface CreateApiKeyOptions {
  expiresAt?: string | Date;
}

export class ApiKeys {
  constructor(private readonly transport: Transport) {}

  /** Create an API key. `rawKey` is returned exactly once here. */
  async create(
    name: string,
    options: CreateApiKeyOptions = {},
  ): Promise<ApiKeyCreated> {
    const body: Record<string, unknown> = { name };
    if (options.expiresAt !== undefined) {
      body["expires_at"] =
        options.expiresAt instanceof Date
          ? options.expiresAt.toISOString()
          : options.expiresAt;
    }
    const response = await this.transport.send({
      method: "POST",
      path: "/api-keys",
      body,
    });
    return toApiKeyCreated(await response.json());
  }

  async list(): Promise<ApiKey[]> {
    const response = await this.transport.send({
      method: "GET",
      path: "/api-keys",
    });
    return toApiKeyList(await response.json());
  }

  async delete(apiKeyId: string): Promise<void> {
    await this.transport.send({
      method: "DELETE",
      path: `/api-keys/${encodeURIComponent(apiKeyId)}`,
    });
  }
}
