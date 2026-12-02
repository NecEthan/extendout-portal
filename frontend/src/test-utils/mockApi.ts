import {
  AxiosError,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import { api } from "@/lib/api/axiosClient";

/**
 * Replaces the axios transport on the shared `api` instance, so requests go
 * through the real config and interceptors but never hit the network.
 * Queue a response per request with `respond(status, data)`; read what was
 * sent from `lastRequest()`.
 */
const adapter = jest.fn<Promise<AxiosResponse>, [InternalAxiosRequestConfig]>();
api.defaults.adapter = adapter;

beforeEach(() => adapter.mockReset());

export function respond(status: number, data?: unknown): void {
  adapter.mockImplementationOnce(async (config) => {
    const response: AxiosResponse = {
      data,
      status,
      statusText: "",
      headers: {},
      config,
    };
    if (status >= 200 && status < 300) return response;
    throw new AxiosError(
      `Request failed with status code ${status}`,
      AxiosError.ERR_BAD_RESPONSE,
      config,
      null,
      response
    );
  });
}

export function networkError(): void {
  adapter.mockImplementationOnce(async (config) => {
    throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config);
  });
}

export function lastRequest(): InternalAxiosRequestConfig {
  const calls = adapter.mock.calls;
  if (calls.length === 0) throw new Error("No request was sent");
  return calls[calls.length - 1][0];
}

/** Answers every request by its URL, for pages that send several requests at
 * once (so their order isn't fixed). URLs not listed get a 404. */
export function respondByUrl(routes: Record<string, unknown>): void {
  adapter.mockImplementation(async (config) => {
    const url = config.url ?? "";
    const found = url in routes;
    const response: AxiosResponse = {
      data: found ? routes[url] : { detail: "Not found" },
      status: found ? 200 : 404,
      statusText: "",
      headers: {},
      config,
    };
    if (found) return response;
    throw new AxiosError(
      `Request failed with status code 404`,
      AxiosError.ERR_BAD_REQUEST,
      config,
      null,
      response
    );
  });
}
