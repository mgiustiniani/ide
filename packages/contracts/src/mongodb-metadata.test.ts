import { describe, expect, it } from "vitest";
import { isMongoDocumentId } from "./mongodb-document-id";
import { isMongoMetadataAuthorization, isMongoMetadataResult, type MongoMetadataRequest } from "./mongodb-metadata";

const request: MongoMetadataRequest = { workspaceId: "one", generation: 1, authorityRevision: 7,
  requestId: "00000000-0000-4000-8000-000000000001", port: 27017, trusted: true };
const authorization = { ...request, handle: "1234567890abcdef1234567890abcdef" };

describe("MongoDB metadata response boundary", () => {
  it("requires the exact request and a native-shaped handle", () => {
    expect(isMongoMetadataAuthorization(authorization, request)).toBe(true);
    expect(isMongoMetadataAuthorization({ ...authorization, generation: 2 }, request)).toBe(false);
    expect(isMongoMetadataAuthorization({ ...authorization, handle: "not-a-handle" }, request)).toBe(false);
    expect(isMongoMetadataResult({ ...authorization, handle: "f".repeat(32), names: [] }, authorization)).toBe(false);
  });

  it("accepts bounded Unicode names and rejects lossy, repeated or excessive values", () => {
    expect(isMongoMetadataResult({ ...authorization, names: ["dati", "é".repeat(127)] }, authorization)).toBe(true);
    for (const names of [
      [""], ["same", "same"], ["a\nb"], ["\ud800"], ["é".repeat(128)],
      Array.from({ length: 257 }, (_, index) => `db${index}`),
      Array.from({ length: 130 }, (_, index) => `${String(index).padStart(3, "0")}${"x".repeat(252)}`),
    ]) expect(isMongoMetadataResult({ ...authorization, names }, authorization)).toBe(false);
  });

  it("binds a bounded document sample to the authorized collection", () => {
    const scope = { ...authorization, database: "local", collection: "records" };
    const document = '{"id":{"$numberLong":"9007199254740993"}}';
    const firstPage = Array.from({ length: 20 }, () => document);
    expect(isMongoMetadataResult({ ...scope, documents: [], hasMore: false }, scope)).toBe(true);
    expect(isMongoMetadataResult({ ...scope, documents: firstPage, hasMore: true }, scope)).toBe(true);
    expect(isMongoMetadataResult({ ...scope, collection: "other", documents: [document], hasMore: false }, scope)).toBe(false);
    expect(isMongoMetadataResult({ ...scope, names: ["records"] }, scope)).toBe(false);
    expect(isMongoMetadataResult({ ...authorization, documents: [document], hasMore: false }, authorization)).toBe(false);
    expect(isMongoMetadataResult({ ...scope, documents: [document], hasMore: true }, scope)).toBe(false);
    for (const documents of [
      [...firstPage, document],
      ["[]"],
      ['{"text":"\ud800"}'],
      [JSON.stringify({ text: "é".repeat(4096) })],
      Array.from({ length: 20 }, () => JSON.stringify({ text: "x".repeat(2500) })),
    ]) expect(isMongoMetadataResult({ ...scope, documents, hasMore: false }, scope)).toBe(false);
  });

  it("accepts only canonical typed ID input within the worker bounds", () => {
    expect(isMongoDocumentId({ kind: "integer", value: "9223372036854775807" })).toBe(true);
    expect(isMongoDocumentId({ kind: "integer", value: "-9223372036854775808" })).toBe(true);
    expect(isMongoDocumentId({ kind: "string", value: "é".repeat(256) })).toBe(true);
    for (const id of [
      { kind: "objectId", value: `${"a".repeat(24)}\n` }, { kind: "string", value: "é".repeat(257) },
      { kind: "string", value: "\ud800" }, { kind: "string", value: { $ne: null } },
      { kind: "integer", value: "9223372036854775808" }, { kind: "integer", value: "-0" },
      { kind: "integer", value: "10\n" }, { kind: "integer", value: "+10" },
      { kind: "integer", value: "01" }, { kind: "integer", value: "1.25" },
    ]) expect(isMongoDocumentId(id)).toBe(false);
  });

  it("correlates an exact typed lookup and refuses an unrelated or ambiguous result", () => {
    const lookup = { kind: "integer", value: "9007199254740993" } as const;
    const scope = { ...authorization, database: "local", collection: "records", lookup };
    const document = '{"_id":{"$numberLong":"9007199254740993"}}';
    expect(isMongoMetadataResult({ ...scope, documents: [], hasMore: false }, scope)).toBe(true);
    expect(isMongoMetadataResult({ ...scope, documents: [document], hasMore: false }, scope)).toBe(true);
    for (const texts of [[document, document], ['{"_id":{"$numberInt":"9007199254740993"}}'],
      ['{"_id":{"$numberLong":"9007199254740992"}}'], ['{"_id":"9007199254740993"}']]) {
      expect(isMongoMetadataResult({ ...scope, documents: texts, hasMore: false }, scope)).toBe(false);
    }
    expect(isMongoMetadataAuthorization({ ...scope, collection: undefined }, { ...scope, collection: undefined })).toBe(false);
    expect(isMongoMetadataResult({ ...scope, lookup: { ...lookup, kind: "string" }, documents: [], hasMore: false }, scope)).toBe(false);
  });

  it("binds index catalogs to index consent and refuses ambiguous or oversized descriptors", () => {
    const collection = { ...authorization, database: "local", collection: "records" };
    const scope = { ...collection, operation: "listIndexes" } as const;
    const keys = [{ field: "zeta", kind: 1 }, { field: "alpha", kind: -1 }];
    const index = { name: "compound", keys, options: '{"hidden":true}' };
    expect(isMongoMetadataResult({ ...scope, indexes: [index] }, scope)).toBe(true);
    expect(isMongoMetadataResult({ ...collection, indexes: [index] }, collection)).toBe(false);
    expect(isMongoMetadataResult({ ...scope, documents: [], hasMore: false }, scope)).toBe(false);
    expect(isMongoMetadataAuthorization({ ...scope, lookup: { kind: "integer", value: "9" } },
      { ...scope, lookup: { kind: "integer", value: "9" } })).toBe(false);
    for (const indexes of [
      [index, index],
      [{ ...index, keys: [keys[0], keys[0]] }],
      [{ ...index, keys: [{ field: "wrong", kind: 0 }] }],
      [{ ...index, options: "[]" }],
      [{ ...index, options: '{"key":{}}' }],
      [{ ...index, options: JSON.stringify({ filter: "x".repeat(8192) }) }],
      Array.from({ length: 65 }, (_, i) => ({ ...index, name: String(i) })),
    ]) expect(isMongoMetadataResult({ ...scope, indexes }, scope)).toBe(false);
  });
});
