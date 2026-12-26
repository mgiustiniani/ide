import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ConnectionProfilePort } from "@ide/web-core/ports";
import { ConnectionProfilesSettings } from "./ConnectionProfilesSettings";

function createPort(overrides: Partial<ConnectionProfilePort> = {}): ConnectionProfilePort {
  return {
    listProfiles: vi.fn().mockResolvedValue([]),
    saveProfile: vi.fn(async (profile) => profile),
    removeProfile: vi.fn().mockResolvedValue(undefined),
    getWindowAssignment: vi.fn().mockResolvedValue(null),
    assignWindowProfile: vi.fn(async (windowId, profileId) => ({
      windowId,
      profileId,
      effectiveTransport: "tor" as const,
      failClosed: true,
      availability: "unavailable" as const,
      reason: "Tor SOCKS5 proxy unreachable (fail-closed).",
    })),
    probeTransportAvailability: vi.fn().mockResolvedValue({
      transport: "vpn" as const,
      availability: "available" as const,
      platform: "linux" as const,
      detectedInterfaces: ["wg0"],
      detectedProfiles: ["Work VPN"],
      reason: "Detected 1 active tunnel interface(s) and 1 NetworkManager VPN profile(s).",
    }),
    ...overrides,
  };
}

describe("ConnectionProfilesSettings", () => {
  it("probes VPN availability and displays detected interfaces and profiles", async () => {
    const port = createPort();
    render(<ConnectionProfilesSettings port={port} />);

    fireEvent.click(screen.getByRole("button", { name: "Probe VPN" }));
    await screen.findByText(/Interfaces: wg0/);
    expect(screen.getByText(/VPN profiles: Work VPN/)).toBeDefined();
    expect(port.probeTransportAvailability).toHaveBeenCalledWith("vpn");
  });

  it("saves a validated Tor profile with fail-closed leak-safe defaults", async () => {
    const port = createPort();
    render(<ConnectionProfilesSettings port={port} />);

    fireEvent.change(screen.getByLabelText("Profile ID"), { target: { value: "tor-win" } });
    fireEvent.change(screen.getByLabelText("Profile label"), { target: { value: "Tor Window" } });
    fireEvent.change(screen.getByLabelText("Transport"), { target: { value: "tor" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => {
      expect(port.saveProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "tor-win",
          label: "Tor Window",
          transport: "tor",
          policy: {
            failClosed: true,
            allowMdnsDiscovery: false,
            remoteDnsOnly: true,
          },
          tor: expect.objectContaining({
            socksHost: "127.0.0.1",
            socksPort: 9050,
            isolateStream: true,
            allowLanDestinations: false,
          }),
        }),
      );
    });
  });
});
