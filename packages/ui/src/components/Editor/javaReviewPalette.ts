import type { CommandPaletteCommand } from "../CommandPalette";
import { javaReviewCommand, reviewJavaEditorCommand, type JavaEditorFileActions } from "./javaReviewCommands";

type Review = Parameters<JavaEditorFileActions["review"]>;

export function javaReviewPaletteCommands(
  actions: JavaEditorFileActions | undefined,
  document: Review[1],
  cursor: Review[2],
): CommandPaletteCommand[] {
  return actions?.operations.flatMap((operation) => {
    const { input, paletteLabel, shortcut } = javaReviewCommand(operation, actions);
    if (!paletteLabel || (input === "cursor" && !cursor)) return [];
    return [{
      id: `java.refactor.${operation}`,
      label: paletteLabel,
      category: "Java · Refactor",
      ...(shortcut ? { shortcut } : {}),
      run: () => reviewJavaEditorCommand(actions, operation, document, input === "cursor" ? cursor : undefined),
    }];
  }) ?? [];
}
