import * as Cloudflare from "@alchemy.run/cloudflare";

export const QuarryDatabase = Cloudflare.D1.Database("QuarryDb", {
  migrations: "./migrations",
  importFiles: ["./seed/0001_seed.sql"],
});
