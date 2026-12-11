export const kotlinFileKindLabels = {
  class: "Class",
  interface: "Interface",
  object: "Object",
  "data class": "Data class",
  "enum class": "Enum class",
  "annotation class": "Annotation class",
  file: "File without a declaration",
} as const;
export type KotlinFileKind = keyof typeof kotlinFileKindLabels;

const hardKeywords = new Set([
  "as", "break", "class", "continue", "do", "else", "false", "for", "fun", "if", "in",
  "interface", "is", "null", "object", "package", "return", "super", "this", "throw",
  "true", "try", "typealias", "typeof", "val", "var", "when", "while",
]);

function isKotlinIdentifier(value: string) {
  return /^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(value) && !/^_+$/u.test(value) && !hardKeywords.has(value);
}

function canQuotePackageSegment(value: string): boolean {
  // The JVM writes each package component as a directory in compiler output.
  return value.trim() !== "" && !/[`./\\:;[\]<>"|?*\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}

export function kotlinPackageForDirectory(directory: string, sourceRoot: string | null): string {
  if (sourceRoot === null || directory === sourceRoot) return "";
  if (sourceRoot && !directory.startsWith(`${sourceRoot}/`)) return "";
  const segments = (sourceRoot ? directory.slice(sourceRoot.length + 1) : directory).split("/");
  if (!segments.every(canQuotePackageSegment)) return "";
  return segments.map(segment => isKotlinIdentifier(segment) ? segment : `\`${segment}\``).join(".");
}

export function createKotlinFileDraft(name: string, packageInput: string, kind: KotlinFileKind) {
  const stem = name.trim().replace(/\.kt$/u, "");
  const packageName = packageInput.trim();
  if (!isKotlinIdentifier(stem)) {
    throw new Error("Enter a Kotlin name using letters, digits or underscores and beginning with a letter or underscore.");
  }
  if (packageName && !packageName.split(".").every(segment => isKotlinIdentifier(segment) || (
    segment.startsWith("`") && segment.endsWith("`") && canQuotePackageSegment(segment.slice(1, -1))
  ))) {
    throw new Error("Enter dot-separated Kotlin identifiers. Use backticks around package segments such as `when`.");
  }
  const packageDeclaration = packageName ? `package ${packageName}\n\n` : "";
  let declaration: string;
  switch (kind) {
    case "file":
      declaration = "";
      break;
    case "data class":
      declaration = `data class ${stem}(val value: String)\n`;
      break;
    case "annotation class":
      declaration = `annotation class ${stem}\n`;
      break;
    default:
      declaration = `${kind} ${stem} {\n}\n`;
  }
  return { fileName: `${stem}.kt`, source: packageDeclaration + declaration };
}
