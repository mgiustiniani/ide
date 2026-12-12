import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { javaReviewPaletteCommands } from "../../../packages/ui/src/components/Editor/javaReviewPalette.js";

const document = { path: "Sample.java", text: "class Sample { void greet() {} }", version: 3 };
const cursor = { line: 1, column: 21 };
type ReviewArguments = Parameters<NonNullable<Parameters<typeof javaReviewPaletteCommands>[0]>["review"]>;

interface ReviewWorld {
  reviews: ReviewArguments[];
}

Given<ReviewWorld>("a Java editor contribution offers managed member rename at a current cursor", function () {
  this.reviews = [];
});

When<ReviewWorld>("the person chooses the member rename review in the command palette", function () {
  const commands = javaReviewPaletteCommands({
    operations: ["rename-member"],
    context: { workspaceId: "test", generation: 1 },
    review: (...review) => { this.reviews.push(review); },
    reviewLsp: () => assert.fail("Managed rename was delegated to client preview"),
  }, document, cursor);
  const rename = commands.find(({ id }) => id === "java.refactor.rename-member");
  assert.ok(rename);
  assert.equal(rename.shortcut, "F2");
  return rename.run();
});

Then<ReviewWorld>("the palette forwards the current document and cursor to managed review without applying a change", function () {
  assert.deepEqual(this.reviews, [["rename-member", document, cursor]]);
});
