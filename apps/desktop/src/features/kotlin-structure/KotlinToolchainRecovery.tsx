import {
  KotlinCompilerSettingsRequiredError,
  KotlinProjectJdkRequiredError,
  KotlinScriptToolchainRequiredError,
} from "@ide/contracts";

type RecoveryTarget = "compiler" | "jdk";
export type KotlinToolchainRecovery = RecoveryTarget | "both";

export function kotlinToolchainRecovery(error: unknown): KotlinToolchainRecovery | undefined {
  if (error instanceof KotlinCompilerSettingsRequiredError) return "compiler";
  if (error instanceof KotlinProjectJdkRequiredError) return "jdk";
  if (error instanceof KotlinScriptToolchainRequiredError) return "both";
}

export function KotlinToolchainRecoveryActions({ error, open }: {
  error: Error;
  open(target: RecoveryTarget): void;
}) {
  const recovery = kotlinToolchainRecovery(error);
  if (!recovery) return null;
  return <div className="flex flex-wrap gap-3">
    {recovery !== "jdk" && <button type="button" className="underline" onClick={() => open("compiler")}>
      Open Kotlin compiler settings
    </button>}
    {recovery !== "compiler" && <button type="button" className="underline" onClick={() => open("jdk")}>
      Open Java Project
    </button>}
  </div>;
}
