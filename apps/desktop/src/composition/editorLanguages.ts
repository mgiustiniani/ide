import { contributeEditorLanguage } from "@ide/ui/monaco/bootstrap";
import { unrealScriptLanguage } from "../features/xcom2/unrealScriptLanguage";

/** Install the editor languages bundled with the desktop application. */
export function registerDesktopEditorLanguages(): boolean {
  return contributeEditorLanguage(unrealScriptLanguage);
}
