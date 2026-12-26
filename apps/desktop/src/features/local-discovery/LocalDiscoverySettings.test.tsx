import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { LocalDiscoveryPort } from "@ide/web-core/ports";
import { LocalDiscoverySettings } from "./LocalDiscoverySettings";

test("scans Synapse-LIE services and renders untrusted TXT observations", async () => {
  const port: LocalDiscoveryPort = {
    browseLocalServices: vi.fn().mockResolvedValue({
      provider: "synapse-mdns",
      platform: "linux",
      apiMajor: 1,
      available: true,
      limited: false,
      observations: 1,
      resolverFailures: 0,
      reason: "observed",
      records: [
        {
          instance: "LIE-Office",
          serviceType: "_synapse-lie._tcp",
          domain: "local",
          host: "pop-os.local",
          address: "192.168.5.161",
          port: 19879,
          interfaceIndex: 4,
          family: "ipv4",
          txt: [
            { key: "api", value: "1", isFlag: false, isBinary: false, valueHex: null },
            { key: "ready", value: null, isFlag: true, isBinary: false, valueHex: null },
            { key: "raw", value: null, isFlag: false, isBinary: true, valueHex: "00ff" },
          ],
          txtTruncated: false,
        },
      ],
    }),
  };

  render(<LocalDiscoverySettings port={port} />);
  fireEvent.click(screen.getByRole("button", { name: "Scan LAN" }));

  await waitFor(() => expect(screen.getByText("1 observation (observed)")).toBeTruthy());
  expect(port.browseLocalServices).toHaveBeenCalledWith({
    serviceType: "_synapse-lie._tcp",
    domain: null,
    windowMs: 2000,
  });
  expect(screen.getByText("LIE-Office")).toBeTruthy();
  expect(screen.getByText("192.168.5.161:19879 (if 4)")).toBeTruthy();
  expect(screen.getByText("api=1")).toBeTruthy();
  expect(screen.getByText("ready")).toBeTruthy();
  expect(screen.getByText("raw=0x00ff")).toBeTruthy();
});

test("reports unavailable libsynapse-mdns honestly without fallback", async () => {
  const port: LocalDiscoveryPort = {
    browseLocalServices: vi.fn().mockResolvedValue({
      provider: "synapse-mdns",
      platform: "windows",
      apiMajor: null,
      available: false,
      limited: false,
      observations: 0,
      resolverFailures: 0,
      reason: "platform-unsupported",
      records: [],
    }),
  };

  render(<LocalDiscoverySettings port={port} />);
  fireEvent.click(screen.getByRole("button", { name: /IDE Peers/i }));
  fireEvent.click(screen.getByRole("button", { name: "Scan LAN" }));

  await waitFor(() =>
    expect(screen.getByText("Discovery unavailable (platform-unsupported)")).toBeTruthy(),
  );
  expect(port.browseLocalServices).toHaveBeenCalledWith({
    serviceType: "_paranoid-ide._tcp",
    domain: null,
    windowMs: 2000,
  });
  expect(screen.getByText(/No fallback provider is used/i)).toBeTruthy();
});
