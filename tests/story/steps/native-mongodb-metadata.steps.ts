import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeMongoMetadataSession } from "../support/native-mongodb-metadata.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeMongoMetadataSession>();
function session(world: StoryWorld): NativeMongoMetadataSession {
  const active = sessions.get(world);
  if (!active) throw new Error("The native MongoDB scenario did not start");
  return active;
}

Given<StoryWorld>("the native MongoDB browser has an isolated workspace and server", { timeout: 60_000 }, async function () {
  const active = new NativeMongoMetadataSession();
  sessions.set(this, active);
  await active.start();
});
When<StoryWorld>("the person lists names from the local MongoDB server", { timeout: 20_000 }, async function () {
  await session(this).listNames();
});
Then<StoryWorld>("the workbench shows the local database name", { timeout: 20_000 }, async function () {
  await session(this).assertNames();
});
When<StoryWorld>("the person selects and authorizes listing collections in the local database", async function () {
  await session(this).listCollections();
});
Then<StoryWorld>("the workbench shows collection names from the selected database", { timeout: 20_000 }, async function () {
  await session(this).assertCollections();
});
When<StoryWorld>("the person selects and authorizes a sample from the startup log collection", async function () {
  await session(this).sampleDocuments();
});
Then<StoryWorld>("the workbench shows the sample in canonical Extended JSON", { timeout: 20_000 }, async function () {
  await session(this).assertDocuments();
});
When<StoryWorld>("the person requests a missing ID and then the exact ID of the sampled document", { timeout: 30_000 }, async function () {
  await session(this).findDocument();
});
Then<StoryWorld>("the workbench shows only the matching document after fresh consent for each ID", { timeout: 20_000 }, async function () {
  await session(this).assertFoundDocument();
});
When<StoryWorld>("the person chooses index inspection and grants fresh consent for the collection", async function () {
  await session(this).listIndexes();
});
Then<StoryWorld>("the workbench shows the index name, ordered keys and options for that collection", { timeout: 20_000 }, async function () {
  await session(this).assertIndexes();
});
When<StoryWorld>("the person reloads and opens the MongoDB browser again", { timeout: 30_000 }, async function () {
  await session(this).reload();
});
Then<StoryWorld>("the previous names and sample are hidden and fresh consent is required", async function () {
  await session(this).assertFreshConsent();
});
Then<StoryWorld>("the native provider refuses the previous page identity", { timeout: 25_000 }, async function () {
  await session(this).assertRetiredDocument();
});
Then<StoryWorld>("the database IDE closes cleanly", { timeout: 25_000 }, async function () {
  await session(this).close();
});
After<StoryWorld>({ tags: "@local-mongo-browser", timeout: 25_000 }, async function () {
  await sessions.get(this)?.dispose();
});
