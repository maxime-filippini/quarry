import { ObjectNotFoundError, ObjectStore } from "@quarry/data";
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

const ObjectKeyParams = Schema.Struct({
  "*": Schema.NonEmptyString,
});

const putObject = HttpRouter.route("PUT", "/*", (request) =>
  Effect.gen(function* () {
    const { "*": key } = yield* HttpRouter.schemaPathParams(ObjectKeyParams);
    const store = yield* ObjectStore;
    const body = new Uint8Array(yield* request.arrayBuffer);
    yield* store.put(key, body, {
      contentType: request.headers["content-type"],
    });
    return HttpServerResponse.empty({ status: 201 });
  }),
);

const getObject = HttpRouter.route(
  "GET",
  "/*",
  Effect.gen(function* () {
    const { "*": key } = yield* HttpRouter.params;
    if (!key) {
      return yield* new ObjectNotFoundError({ key: "" });
    }
    const store = yield* ObjectStore;
    const object = yield* store.get(key);
    return HttpServerResponse.stream(object.stream, {
      contentType: object.contentType,
      contentLength: object.size,
    });
  }),
);

export const ObjectRoutes = HttpRouter.addAll([getObject, putObject], {
  prefix: "/objects",
});
