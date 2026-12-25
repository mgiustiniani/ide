export interface MongoDocumentId {
  kind: "objectId" | "string" | "integer";
  value: string;
}

export function isMongoDocumentId(input: unknown): input is MongoDocumentId {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 2) return false;
  const { kind, value } = input as Partial<MongoDocumentId>;
  if (typeof value !== "string") return false;
  switch (kind) {
    case "objectId": return value.length === 24 && /^[a-f\d]{24}$/iu.test(value);
    case "string": return validStringId(value);
    case "integer": return validIntegerId(value);
    default: return false;
  }
}

function validStringId(value: string): boolean {
  if (value.length > 512 || /\p{Cc}/u.test(value)) return false;
  const bytes = new TextEncoder().encode(value);
  return bytes.length <= 512 && new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) === value;
}

function validIntegerId(value: string): boolean {
  if (!/^(?:0|-?[1-9][0-9]{0,18})$/u.test(value)) return false;
  const integer = BigInt(value);
  return integer.toString() === value && integer >= -(2n ** 63n) && integer < 2n ** 63n;
}

export function sameMongoDocumentId(left: MongoDocumentId | undefined, right: MongoDocumentId | undefined): boolean {
  return left?.kind === right?.kind && left?.value === right?.value;
}

export function matchesMongoDocumentId(id: unknown, lookup: MongoDocumentId): boolean {
  if (lookup.kind === "string") return id === lookup.value;
  if (!id || typeof id !== "object" || Object.keys(id).length !== 1) return false;
  if (lookup.kind === "objectId") return Reflect.get(id, "$oid") === lookup.value.toLowerCase();
  if (Reflect.get(id, "$numberLong") === lookup.value) return true;
  if (Reflect.get(id, "$numberInt") !== lookup.value) return false;
  const integer = Number(lookup.value);
  return integer >= -2147483648 && integer <= 2147483647;
}
