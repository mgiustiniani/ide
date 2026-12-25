/** Desktop activities describe a developer task and accept language-specific views. */
export const desktopToolActivities = {
  navigation: {
    id: "navigation",
    label: "Navigation",
    title: "Code navigation and symbol results",
  },
  run: {
    id: "run",
    label: "Run",
    title: "Build, test, run and debug",
  },
  project: {
    id: "project",
    label: "Project",
    title: "Project model and toolchain",
  },
} as const;
