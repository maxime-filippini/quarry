// Provider-agnostic fetch payload

export type FetchPayload = {
  readonly body: string | Uint8Array;
  readonly contentType?: string;
  readonly rowCount: number;
};
