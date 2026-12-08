import * as Cloudflare from "@alchemy.run/cloudflare";

export const MyEmailPolicy = Cloudflare.Access.Policy("MyEmailPolicy", {
  decision: "allow",
  include: [{ email: "maxime.filippini@gmail.com" }],
});
