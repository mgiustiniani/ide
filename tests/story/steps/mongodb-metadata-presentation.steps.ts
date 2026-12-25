import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type {
  MongoMetadataAuthorization,
  MongoMetadataResult,
} from "../../../packages/contracts/src/mongodb-metadata.js";
import { LocalMongoMetadataController } from "../../../packages/web-core/src/database/LocalMongoMetadataController.js";
import type { MongoMetadataPort } from "../../../packages/web-core/src/ports/mongodb-metadata-port.js";
import type { StoryWorld } from "../support/world.js";

interface Fixture {
  controller: LocalMongoMetadataController;
  authorization?: MongoMetadataAuthorization;
  resolve: (value: MongoMetadataResult) => void;
  browsing?: Promise<void>;
  cancellations: number;
  finished: boolean;
}
const fixtures = new WeakMap<StoryWorld, Fixture>();
const get = (world: StoryWorld): Fixture => {
  const fixture = fixtures.get(world);
  if (!fixture) throw new Error("MongoDB presentation fixture is unavailable");
  return fixture;
};
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

Given<StoryWorld>("a MongoDB metadata presentation with a controlled provider", function () {
  let resolve!: (value: MongoMetadataResult) => void;
  const response = new Promise<MongoMetadataResult>((done) => { resolve = done; });
  const fixture = {} as Fixture;
  const port: MongoMetadataPort = {
    prepare: async (request) => ({ ...request, handle: "1234567890abcdef1234567890abcdef" }),
    execute: async (authorization) => { fixture.authorization = authorization; return response; },
    cancel: async () => { fixture.cancellations++; return true; },
    retryCleanup: async () => fixture.finished ? "settled" : "cancelling",
  };
  Object.assign(fixture, { controller: new LocalMongoMetadataController(port), resolve, cancellations: 0, finished: false });
  fixture.controller.setContext({ workspaceId: "one", generation: 1, authorityRevision: 7 });
  fixtures.set(this, fixture);
});

When<StoryWorld>("the person trusts and requests local database names", async function () {
  const fixture = get(this);
  fixture.controller.setTrusted(true);
  fixture.browsing = fixture.controller.browse(27017);
  await flush();
  assert.ok(fixture.authorization);
});

When<StoryWorld>("the workspace changes before the provider responds", async function () {
  const fixture = get(this);
  fixture.controller.setContext({ workspaceId: "two", generation: 2, authorityRevision: 7 });
  await flush();
  assert.equal(fixture.controller.getSnapshot().status, "cleanup");
});

When<StoryWorld>("the provider finishes the retired request", async function () {
  const fixture = get(this);
  assert.ok(fixture.authorization);
  fixture.finished = true;
  fixture.resolve({ ...fixture.authorization, names: ["retired"] });
  await fixture.browsing;
  await flush();
});

Then<StoryWorld>("no database names are presented and the request is cancelled", function () {
  const fixture = get(this);
  assert.equal(fixture.cancellations, 1);
  assert.deepEqual(fixture.controller.getSnapshot().names, []);
  assert.equal(fixture.controller.getSnapshot().hasResult, false);
  assert.equal(fixture.controller.getSnapshot().status, "idle");
  fixture.controller.dispose();
});
