export type ResendDomain = { id: string; name: string; status: string; records: Array<{ record?: string; name?: string; type?: string; value?: string; priority?: number; status?: string }> };
export function createResendDomains(apiKey: string, options?: { fetchImpl?: typeof fetch }): {
  list(): Promise<ResendDomain[]>;
  ensure(name: string, region?: string): Promise<ResendDomain>;
  get(id: string): Promise<ResendDomain>;
  verify(id: string): Promise<void>;
};
