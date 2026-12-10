import type { Transport } from "../transport";
import {
  toEndpoint,
  toEndpointCreated,
  toEndpointList,
  type Endpoint,
  type EndpointCreated,
} from "../models";

export interface CreateEndpointOptions {
  secret?: string;
}

export interface UpdateEndpointOptions {
  url?: string;
  eventTypes?: string[];
  isActive?: boolean;
}

export class Endpoints {
  constructor(private readonly transport: Transport) {}

  /** Register an endpoint. The signing `secret` is returned exactly once here. */
  async create(
    url: string,
    eventTypes: string[],
    options: CreateEndpointOptions = {},
  ): Promise<EndpointCreated> {
    const body: Record<string, unknown> = { url, event_types: eventTypes };
    if (options.secret !== undefined) body["secret"] = options.secret;
    const response = await this.transport.send({
      method: "POST",
      path: "/endpoints",
      body,
    });
    return toEndpointCreated(await response.json());
  }

  async list(): Promise<Endpoint[]> {
    const response = await this.transport.send({
      method: "GET",
      path: "/endpoints",
    });
    return toEndpointList(await response.json());
  }

  async get(endpointId: string): Promise<Endpoint> {
    const response = await this.transport.send({
      method: "GET",
      path: `/endpoints/${encodeURIComponent(endpointId)}`,
    });
    return toEndpoint(await response.json());
  }

  async update(
    endpointId: string,
    options: UpdateEndpointOptions = {},
  ): Promise<Endpoint> {
    const body: Record<string, unknown> = {};
    if (options.url !== undefined) body["url"] = options.url;
    if (options.eventTypes !== undefined)
      body["event_types"] = options.eventTypes;
    if (options.isActive !== undefined) body["is_active"] = options.isActive;
    const response = await this.transport.send({
      method: "PATCH",
      path: `/endpoints/${encodeURIComponent(endpointId)}`,
      body,
    });
    return toEndpoint(await response.json());
  }

  async delete(endpointId: string): Promise<void> {
    await this.transport.send({
      method: "DELETE",
      path: `/endpoints/${encodeURIComponent(endpointId)}`,
    });
  }
}
