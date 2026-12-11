import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { KotlinCompilerSettingsPanel } from "./KotlinCompilerSettingsPanel";

const repositoryCompiler = {
  compilerJar: "/cache/kotlin-compiler.jar",
  compilerClasspath: ["/cache/kotlin-stdlib.jar"],
  verifiedRepository: "/cache",
};

it("loads from local caches for review and keeps the configuration when save verification fails", async () => {
  const read = vi.fn(async () => null);
  const discover = vi.fn(async () => repositoryCompiler);
  const save = vi.fn().mockRejectedValueOnce(new Error("Compiler artifact does not match."));
  const onChanged = vi.fn();
  render(<KotlinCompilerSettingsPanel {...{ read, discover, save, onChanged }} />);
  const repository = screen.getByLabelText("Maven repository, Gradle user home, or shared Gradle cache");
  await waitFor(() => expect(repository).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Find Kotlin 2.0.21 in local caches" }));
  await screen.findByText(/Review the paths and save/u);
  expect(discover).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(repository).toHaveProperty("value", "/cache");
  expect(save).not.toHaveBeenCalled();

  const submit = screen.getByRole("button", { name: "Save Kotlin compiler" });
  fireEvent.click(submit);
  expect((await screen.findByRole("alert")).textContent).toContain("Compiler artifact does not match.");
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining(repositoryCompiler));
  expect(onChanged).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("KtLint 1.5.0 standalone JAR (optional)"), { target: { value: "/format.jar" } });
  fireEvent.click(submit);
  await screen.findByText("Kotlin compiler saved.");
  expect(save).toHaveBeenLastCalledWith({ ...repositoryCompiler, formatterJar: "/format.jar" });
  expect(onChanged).toHaveBeenCalledOnce();
});

it("saves explicitly edited compiler paths as manual configuration", async () => {
  const read = vi.fn(async () => repositoryCompiler);
  const save = vi.fn(async () => undefined);
  render(<KotlinCompilerSettingsPanel read={read} discover={vi.fn()} save={save} onChanged={vi.fn()} />);
  const dependency = screen.getByLabelText("Dependency JARs, one absolute path per line");
  await waitFor(() => expect(dependency).toHaveProperty("value", "/cache/kotlin-stdlib.jar"));
  fireEvent.change(dependency, { target: { value: "/manual/kotlin-stdlib.jar" } });
  await screen.findByText("The edited paths will be saved as a manual compiler configuration.");
  fireEvent.click(screen.getByRole("button", { name: "Save Kotlin compiler" }));
  await screen.findByText("Kotlin compiler saved.");
  expect(save).toHaveBeenCalledWith({
    compilerJar: "/cache/kotlin-compiler.jar", compilerClasspath: ["/manual/kotlin-stdlib.jar"],
    formatterJar: undefined, verifiedRepository: undefined,
  });
});

it("loads from either configured project cache without replacing the saved compiler until Save", async () => {
  const saved = { ...repositoryCompiler, formatterJar: "/format.jar" };
  const loaded = {
    compilerJar: "/gradle/compiler.jar",
    compilerClasspath: ["/gradle/stdlib.jar"],
    verifiedRepository: "/gradle",
  };
  const read = vi.fn(async () => saved);
  const discover = vi.fn()
    .mockRejectedValueOnce(new Error("Compiler artifact kotlin-stdlib-2.0.21.jar is missing."))
    .mockResolvedValueOnce(loaded);
  const save = vi.fn(async () => undefined);
  const onChanged = vi.fn();
  render(<KotlinCompilerSettingsPanel {...{ read, discover, save, onChanged }}
    projectMavenRepository="/maven" projectGradleUserHome="/gradle" />);

  const repository = screen.getByLabelText("Maven repository, Gradle user home, or shared Gradle cache");
  await waitFor(() => expect(repository).toHaveProperty("value", saved.verifiedRepository));
  expect(discover).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Load from project Maven repository" }));
  expect((await screen.findByRole("alert")).textContent).toContain("kotlin-stdlib-2.0.21.jar is missing");
  expect(discover).toHaveBeenLastCalledWith("/maven");
  expect(repository).toHaveProperty("value", saved.verifiedRepository);
  expect(screen.getByLabelText("Compiler JAR")).toHaveProperty("value", saved.compilerJar);

  fireEvent.click(screen.getByRole("button", { name: "Load from project Gradle user home" }));
  await screen.findByText(/Review the paths and save/u);
  expect(discover).toHaveBeenLastCalledWith("/gradle");
  expect(repository).toHaveProperty("value", "/gradle");
  expect(screen.getByLabelText("Compiler JAR")).toHaveProperty("value", loaded.compilerJar);
  expect(save).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Save Kotlin compiler" }));
  await screen.findByText("Kotlin compiler saved.");
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith({ ...loaded, formatterJar: saved.formatterJar });
  expect(onChanged).toHaveBeenCalledOnce();
});

it("retains both verified Gradle roots when saving a split cache configuration", async () => {
  const split = {
    ...repositoryCompiler,
    compilerClasspath: ["/shared/kotlin-stdlib.jar"],
    verifiedSharedGradleCache: "/shared",
  };
  const discover = vi.fn(async () => split);
  const save = vi.fn(async () => undefined);
  render(<KotlinCompilerSettingsPanel read={async () => null} discover={discover} save={save} onChanged={vi.fn()} />);
  const find = screen.getByRole("button", { name: "Find Kotlin 2.0.21 in local caches" });
  await waitFor(() => expect(find).toHaveProperty("disabled", false));
  fireEvent.click(find);
  await screen.findByText("/shared");
  fireEvent.click(screen.getByRole("button", { name: "Save Kotlin compiler" }));
  await screen.findByText("Kotlin compiler saved.");
  expect(save).toHaveBeenLastCalledWith(split);

  fireEvent.change(screen.getByLabelText("Dependency JARs, one absolute path per line"), {
    target: { value: "/manual/kotlin-stdlib.jar" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Kotlin compiler" }));
  await screen.findByText("Kotlin compiler saved.");
  expect(save).toHaveBeenLastCalledWith({
    compilerJar: split.compilerJar, compilerClasspath: ["/manual/kotlin-stdlib.jar"],
    formatterJar: undefined, verifiedRepository: undefined,
  });
  expect(screen.queryByText("/shared")).toBeNull();
});
