import * as Cloudflare from "@alchemy.run/cloudflare";
import { Effect, Schema } from "effect";

/* Effects involved in tasks should generally be defined in an infrastructure
agnostic way. This is why we define schemas for the event trigger, which will
get satisfied by the cloudflare workflow event.
*/

export const CronTrigger = Schema.TaggedStruct("cron", {
  cron: Schema.String,
  scheduledAt: Schema.Date,
});

export const ManualTrigger = Schema.TaggedStruct("manual", {
  requestedAt: Schema.Date,
});

export const RunTrigger = Schema.Union([CronTrigger, ManualTrigger]).pipe(
  Schema.toTaggedUnion("_tag"),
);
export type RunTrigger = typeof RunTrigger.Type;

const hello = (trigger: RunTrigger) =>
  Effect.gen(function* () {
    const atIso = RunTrigger.match({
      cron: (t) => t.scheduledAt,
      manual: (t) => t.requestedAt,
    })(trigger).toISOString();

    const out = { trigger: trigger._tag, atIso };

    yield* Effect.log(out);

    return out;
  });

function runTriggerFromWorkflowEvent(
  event: Cloudflare.Workflows.WorkflowEvent["Service"],
): RunTrigger {
  if (event.schedule) {
    return CronTrigger.make({
      cron: event.schedule.cron,
      scheduledAt: new Date(event.schedule.scheduledTime),
    });
  }

  return ManualTrigger.make({ requestedAt: event.timestamp });
}

export default class DailyRun extends Cloudflare.Workflow<DailyRun>()(
  "DailyRun",
  { schedules: ["0 6 * * 2-6"] },
  Effect.gen(function* () {
    yield* Effect.void; // just to avoid warning
    return Effect.fn(function* () {
      const event = yield* Cloudflare.Workflows.WorkflowEvent;
      const trigger = runTriggerFromWorkflowEvent(event);
      const hello_ = yield* Cloudflare.Workflows.task("hello", hello(trigger));
      return hello_;
    });
  }),
) {}
