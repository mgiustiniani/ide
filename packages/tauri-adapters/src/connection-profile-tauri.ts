import type {
  ConnectionTransportKind,
  TransportAvailabilityReport,
  WindowConnectionAssignment,
  WindowConnectionProfile,
} from "@ide/contracts";
import type { ConnectionProfilePort } from "@ide/web-core/ports";
import { invoke } from "@tauri-apps/api/core";

export class TauriConnectionProfileAdapter implements ConnectionProfilePort {
  listProfiles(): Promise<readonly WindowConnectionProfile[]> {
    return invoke<WindowConnectionProfile[]>("list_connection_profiles");
  }

  saveProfile(profile: WindowConnectionProfile): Promise<WindowConnectionProfile> {
    return invoke<WindowConnectionProfile>("save_connection_profile", { profile });
  }

  removeProfile(profileId: string): Promise<void> {
    return invoke<void>("remove_connection_profile", { profileId });
  }

  getWindowAssignment(windowId: string): Promise<WindowConnectionAssignment | null> {
    return invoke<WindowConnectionAssignment | null>("get_window_connection_assignment", {
      windowId,
    });
  }

  assignWindowProfile(windowId: string, profileId: string): Promise<WindowConnectionAssignment> {
    return invoke<WindowConnectionAssignment>("assign_window_connection_profile", {
      windowId,
      profileId,
    });
  }

  probeTransportAvailability(
    transport: ConnectionTransportKind,
  ): Promise<TransportAvailabilityReport> {
    return invoke<TransportAvailabilityReport>("probe_connection_transport", { transport });
  }
}
