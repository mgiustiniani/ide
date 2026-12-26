import { describe, expect, it } from "vitest";
import {
  CONNECTION_PROFILE_SCHEMA_VERSION,
  defaultPolicyForTransport,
  isValidOnionHost,
  validateWindowConnectionProfile,
  type WindowConnectionProfile,
} from "../connection-profile";

const VALID_V3_ONION = "abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrstuvwx.onion";

function baseProfile(overrides: Partial<WindowConnectionProfile>): WindowConnectionProfile {
  const transport = overrides.transport ?? "direct";
  return {
    schemaVersion: CONNECTION_PROFILE_SCHEMA_VERSION,
    id: "window-profile-1",
    label: "Dedicated Profile",
    transport,
    policy: defaultPolicyForTransport(transport),
    ...overrides,
  };
}

describe("defaultPolicyForTransport", () => {
  it("uses fail-closed leak-safe defaults for Tor, VPN, and Thunderbolt", () => {
    expect(defaultPolicyForTransport("tor")).toEqual({
      failClosed: true,
      allowMdnsDiscovery: false,
      remoteDnsOnly: true,
    });
    expect(defaultPolicyForTransport("vpn")).toEqual({
      failClosed: true,
      allowMdnsDiscovery: false,
      remoteDnsOnly: true,
    });
    expect(defaultPolicyForTransport("thunderbolt")).toEqual({
      failClosed: true,
      allowMdnsDiscovery: true,
      remoteDnsOnly: false,
    });
  });
});

describe("isValidOnionHost", () => {
  it("accepts v2/v3 onion addresses with optional valid port", () => {
    expect(isValidOnionHost(VALID_V3_ONION)).toBe(true);
    expect(isValidOnionHost(`${VALID_V3_ONION}:443`)).toBe(true);
    expect(isValidOnionHost("facebookcorewwwi.onion")).toBe(true);
    expect(isValidOnionHost("example.com")).toBe(false);
    expect(isValidOnionHost(`${VALID_V3_ONION}:99999`)).toBe(false);
    expect(isValidOnionHost(`${VALID_V3_ONION}:0`)).toBe(false);
  });
});

describe("validateWindowConnectionProfile", () => {
  it("accepts valid VPN, Thunderbolt, and Tor profiles", () => {
    expect(
      validateWindowConnectionProfile(
        baseProfile({
          id: "mac-vpn",
          transport: "vpn",
          vpn: {
            profileName: "Corporate WireGuard",
            interfaceName: "utun4",
            backendHint: "macos-ne",
            requireConnected: true,
          },
        }),
      ).id,
    ).toBe("mac-vpn");

    expect(
      validateWindowConnectionProfile(
        baseProfile({
          id: "tb-bridge",
          transport: "thunderbolt",
          thunderbolt: {
            interfaceName: "thunderbolt0",
            peerAddress: "fe80::1",
            ipv6ZoneId: "thunderbolt0",
            mtuHint: 9000,
          },
        }),
      ).id,
    ).toBe("tb-bridge");

    expect(
      validateWindowConnectionProfile(
        baseProfile({
          id: "tor-win",
          transport: "tor",
          tor: {
            socksHost: "127.0.0.1",
            socksPort: 9050,
            isolateStream: true,
            onionEndpoint: `${VALID_V3_ONION}:8443`,
            allowLanDestinations: false,
          },
        }),
      ).id,
    ).toBe("tor-win");
  });

  it("refuses Tor profiles that permit local DNS or mDNS leaks", () => {
    expect(() =>
      validateWindowConnectionProfile(
        baseProfile({
          transport: "tor",
          policy: { failClosed: true, allowMdnsDiscovery: false, remoteDnsOnly: false },
          tor: {
            socksHost: "127.0.0.1",
            socksPort: 9050,
            isolateStream: true,
            allowLanDestinations: false,
          },
        }),
      ),
    ).toThrow(/remoteDnsOnly/);

    expect(() =>
      validateWindowConnectionProfile(
        baseProfile({
          transport: "tor",
          policy: { failClosed: true, allowMdnsDiscovery: true, remoteDnsOnly: true },
          tor: {
            socksHost: "127.0.0.1",
            socksPort: 9050,
            isolateStream: true,
            allowLanDestinations: false,
          },
        }),
      ),
    ).toThrow(/allowMdnsDiscovery/);
  });

  it("refuses .onion endpoints on non-Tor profiles and fe80 Thunderbolt without zone ID", () => {
    expect(() =>
      validateWindowConnectionProfile(
        baseProfile({
          transport: "thunderbolt",
          thunderbolt: {
            interfaceName: "thunderbolt0",
            peerAddress: VALID_V3_ONION,
          },
        }),
      ),
    ).toThrow(/\.onion/);

    expect(() =>
      validateWindowConnectionProfile(
        baseProfile({
          transport: "thunderbolt",
          thunderbolt: {
            interfaceName: "thunderbolt0",
            peerAddress: "fe80::1",
          },
        }),
      ),
    ).toThrow(/ipv6ZoneId/);
  });

  it("refuses invalid VPN interface names and missing transport options", () => {
    expect(() =>
      validateWindowConnectionProfile(
        baseProfile({
          transport: "vpn",
        }),
      ),
    ).toThrow(/requires vpn options/);

    expect(() =>
      validateWindowConnectionProfile(
        baseProfile({
          transport: "vpn",
          vpn: {
            profileName: "Home WG",
            interfaceName: "wg0; rm -rf /",
            backendHint: "wireguard",
            requireConnected: true,
          },
        }),
      ),
    ).toThrow(/interface name/);
  });
});
