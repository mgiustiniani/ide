import type { LocalModelPresetScope, LocalModelProfile } from "@ide/contracts";

export interface LocalModelPreset {
  readonly name: string;
  readonly profile: Readonly<LocalModelProfile>;
}

export interface LocalModelPresetPersistence {
  read(scope: LocalModelPresetScope): Promise<string | null>;
  write(scope: LocalModelPresetScope, expected: string | null, content: string): Promise<void>;
}

export interface LocalModelPresetSnapshot {
  readonly presets: readonly LocalModelPreset[];
  readonly serialized: string | null;
}

const MAX_PRESETS = 12;
const MAX_STORAGE_LENGTH = 16 * 1024;
const INVALID_STORAGE = "Saved local model profiles are invalid. Existing data was preserved.";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validLocalModelBudget(contextWindow: number, maxTokens: number): boolean {
  return Number.isInteger(contextWindow) && contextWindow >= 128 && contextWindow <= 1_048_576 &&
    Number.isInteger(maxTokens) && maxTokens >= 1 && maxTokens <= 4_096 && maxTokens < contextWindow;
}

function decodeProfile(value: unknown): LocalModelProfile | null {
  if (!record(value) || Object.keys(value).length !== 4) return null;
  const { port, modelId, contextWindow, maxTokens } = value;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65_535 ||
      typeof modelId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,255}$/u.test(modelId) ||
      typeof contextWindow !== "number" || typeof maxTokens !== "number" ||
      !validLocalModelBudget(contextWindow, maxTokens)) return null;
  return { port, modelId, contextWindow, maxTokens };
}

export function normalizePresetName(value: string): string {
  const name = value.trim().normalize("NFC");
  if (!name || name.length > 64 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name))
    throw new Error("Enter a visible profile name of up to 64 characters.");
  return name;
}

function decodePresets(serialized: string | null): readonly LocalModelPreset[] {
  if (serialized === null) return [];
  if (serialized.length > MAX_STORAGE_LENGTH) throw new Error(INVALID_STORAGE);
  const decoded: unknown = JSON.parse(serialized);
  if (!record(decoded) || Object.keys(decoded).length !== 2 || decoded.version !== 1 ||
      !Array.isArray(decoded.presets) || decoded.presets.length > MAX_PRESETS) throw new Error(INVALID_STORAGE);
  const presets: LocalModelPreset[] = [];
  const names = new Set<string>();
  for (const candidate of decoded.presets as unknown[]) {
    if (!record(candidate) || Object.keys(candidate).length !== 2 || typeof candidate.name !== "string")
      throw new Error(INVALID_STORAGE);
    const name = normalizePresetName(candidate.name);
    const profile = decodeProfile(candidate.profile);
    if (name !== candidate.name || !profile || names.has(name.toLowerCase())) throw new Error(INVALID_STORAGE);
    names.add(name.toLowerCase());
    presets.push({ name, profile });
  }
  return presets;
}

/** Stores launch preferences for one workspace and contribution. */
export class LocalModelPresetStore {
  constructor(private readonly persistence: LocalModelPresetPersistence) {}

  async read(scope: LocalModelPresetScope): Promise<LocalModelPresetSnapshot> {
    const serialized = await this.persistence.read(scope);
    try { return { serialized, presets: decodePresets(serialized) }; }
    catch { throw new Error(INVALID_STORAGE); }
  }

  async save(
    scope: LocalModelPresetScope, expected: LocalModelPresetSnapshot, replacing: string | null,
    proposed: LocalModelPreset,
  ): Promise<LocalModelPresetSnapshot> {
    const name = normalizePresetName(proposed.name);
    const profile = decodeProfile(proposed.profile);
    if (!profile) throw new Error("Select a model and valid launch settings before saving.");
    return this.write(scope, expected, (presets) => {
      const others = presets.filter((preset) => preset.name !== replacing);
      if (others.some((preset) => preset.name.toLowerCase() === name.toLowerCase()))
        throw new Error("A local model profile with this name already exists.");
      if (others.length >= MAX_PRESETS) throw new Error("Remove a saved profile before adding another.");
      return replacing
        ? presets.map((preset) => preset.name === replacing ? { name, profile } : preset)
        : [...presets, { name, profile }];
    });
  }

  remove(scope: LocalModelPresetScope, expected: LocalModelPresetSnapshot, name: string): Promise<LocalModelPresetSnapshot> {
    return this.write(scope, expected, (presets) => presets.filter((preset) => preset.name !== name));
  }

  private async write(
    scope: LocalModelPresetScope, expected: LocalModelPresetSnapshot,
    edit: (presets: readonly LocalModelPreset[]) => readonly LocalModelPreset[],
  ): Promise<LocalModelPresetSnapshot> {
    const presets = edit(decodePresets(expected.serialized));
    const serialized = JSON.stringify({ version: 1, presets });
    await this.persistence.write(scope, expected.serialized, serialized);
    return { presets, serialized };
  }
}
