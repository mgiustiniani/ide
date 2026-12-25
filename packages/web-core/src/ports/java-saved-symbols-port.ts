import type { JavaProjectContextAuthority, JavaSavedSymbolRequest, JavaSavedSymbolResponse } from "@ide/contracts";

export interface JavaSavedSymbolsPort {
  query(request: JavaSavedSymbolRequest): Promise<JavaSavedSymbolResponse>;
  cancel(authority: JavaProjectContextAuthority, requestId: string): Promise<void>;
}
