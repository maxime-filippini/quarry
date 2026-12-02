// Provider-agnostic fetch payload

export type FetchPayload = {
  readonly body: string | Uint8Array;
  readonly contentType?: string;
  readonly rowCount: number;
};

export type RejectedObservation = {
  readonly index: number;
  readonly raw: unknown;
  readonly reason: string;
  readonly cause: unknown;
};
