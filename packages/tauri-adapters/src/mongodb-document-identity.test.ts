import { describe, expect, it, vi } from "vitest";
import { installMongoDocumentIdentity } from "./mongodb-document-identity";

const oldId = "10000000-0000-4000-8000-000000000001";
const newId = "10000000-0000-4000-8000-000000000002";

function page() {
  let show: ((event: { persisted: boolean }) => void) | undefined;
  const target = { addEventListener: vi.fn((_name: string, handler: typeof show) => { show = handler; }) } as unknown as Window;
  return { target, restore: () => show?.({ persisted: true }), show: () => show?.({ persisted: false }) };
}

describe("MongoDB document identity", () => {
  it("keeps each page identity stable until a cached page is restored", () => {
    const first = page();
    const next = vi.fn().mockReturnValueOnce(oldId).mockReturnValueOnce(newId);
    const current = installMongoDocumentIdentity(first.target, next);
    expect(current()).toBe(oldId);
    first.show();
    expect(current()).toBe(oldId);
    first.restore();
    expect(current()).toBe(newId);
    expect(Reflect.get(first.target, "__ideMongoMetadataDocumentId")).toBe(newId);
    expect(Reflect.set(first.target, "__ideMongoMetadataDocumentId", oldId)).toBe(false);
    expect(Reflect.deleteProperty(first.target, "__ideMongoMetadataDocumentId")).toBe(false);
    expect(() => installMongoDocumentIdentity(first.target, next)).toThrow();
  });

  it("fails closed if a secure identity cannot be created or refreshed", () => {
    const first = page();
    expect(() => installMongoDocumentIdentity(first.target, () => "not-a-uuid")).toThrow();
    const second = page();
    const current = installMongoDocumentIdentity(second.target, vi.fn().mockReturnValueOnce(oldId).mockImplementation(() => { throw new Error("unavailable"); }));
    second.restore();
    expect(current()).toBeNull();
    expect(Reflect.get(second.target, "__ideMongoMetadataDocumentId")).toBeNull();
    const third = page();
    const repeated = installMongoDocumentIdentity(third.target, vi.fn().mockReturnValueOnce(oldId).mockReturnValueOnce(newId).mockReturnValue(oldId));
    third.restore();
    expect(repeated()).toBe(newId);
    third.restore();
    expect(repeated()).toBeNull();
  });

  it("rotates when a persisted pageshow event reaches a window", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const target = frame.contentWindow!;
      const current = installMongoDocumentIdentity(target, vi.fn().mockReturnValueOnce(oldId).mockReturnValueOnce(newId));
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: true });
      target.dispatchEvent(event);
      expect(current()).toBe(newId);
    } finally {
      frame.remove();
    }
  });
});
