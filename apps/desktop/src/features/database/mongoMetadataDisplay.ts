const nonPrinting = /[\p{Cf}\p{Zl}\p{Zp}]/gu;

export function displayMongoName(name: string) {
  const text = name.replace(nonPrinting, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`);
  return { text, escaped: text !== name };
}

export function visibleMongoJson(document: string): string {
  return document.replace(nonPrinting, (character) =>
    character.split("").map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));
}
