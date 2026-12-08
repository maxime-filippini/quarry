import * as Cloudflare from "@alchemy.run/cloudflare";

export const AdminCliToken = Cloudflare.Access.ServiceToken("AdminCliToken", {});
