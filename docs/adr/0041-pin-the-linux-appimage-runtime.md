# ADR 0041 — Pin the Linux AppImage Runtime

**Status:** Accepted.

**Context:** The AppImage runtime is the first code that executes when a user opens the package. The default packaging tool can fetch that code from a rolling release while it assembles the executable. That makes the loader depend on the date and network access of the build, even when the application and its dependencies are fixed.

**Decision:** Treat the x86-64 AppImage runtime as an explicit release input. Use a versioned upstream asset with a recorded digest and supply the verified file through the linuxdeploy plugin. Check the runtime embedded in the resulting image before the release workflow runs the installer or publishes the artifact. Keep Tauri responsible for assembling the application directory and AppImage.

**Consequences:** Packaging can use a retained copy of the exact runtime while offline. The release rejects an unexpected loader even if the package can otherwise be opened. Updating the loader requires reviewing the new asset and repeating the package checks. The pin covers the loader. The application, bundled libraries, signing and delivery still have their own acceptance checks. [Supported packaging scope](../runbooks/packaging-and-verification.md)
