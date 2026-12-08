import * as Cloudflare from "@alchemy.run/cloudflare";
import { AdminCliToken } from "../service_tokens/admin_cli.ts";
import { Effect } from "effect";

export const AdminCliPolicy = Effect.gen(function* () {
  const token = yield* AdminCliToken;
  return yield* Cloudflare.Access.Policy("AdminCliPolicy", {
    decision: "non_identity",
    include: [{ serviceToken: token.serviceTokenId }],
  });
});
