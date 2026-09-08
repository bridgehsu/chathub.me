import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const { isOnline, networkInterfacesMock } = vi.hoisted(() => ({
  isOnline: vi.fn(() => true),
  networkInterfacesMock: vi.fn()
}));

vi.mock("electron", () => ({
  net: { isOnline }
}));

vi.mock("os", () => ({
  networkInterfaces: networkInterfacesMock,
  default: { networkInterfaces: networkInterfacesMock }
}));

import { computeNetworkLinkOnline, hasPhysicalIfaceAddress } from "../network-link-monitor.js";

describe("network-link-monitor", () => {
  beforeEach(() => {
    isOnline.mockReturnValue(true);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("treats only non-internal physical ifaces as linked", () => {
    networkInterfacesMock.mockReturnValue({
      lo0: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: null }],
      "vEthernet (Default Switch)": [
        { address: "172.20.0.1", netmask: "255.255.240.0", family: "IPv4", mac: "00:15:5d:00:00:00", internal: false, cidr: null }
      ],
      en0: [{ address: "192.168.1.10", netmask: "255.255.255.0", family: "IPv4", mac: "aa:bb:cc:dd:ee:ff", internal: false, cidr: null }]
    });
    expect(hasPhysicalIfaceAddress()).toBe(true);
  });

  it("returns offline when only virtual / loopback remain", () => {
    networkInterfacesMock.mockReturnValue({
      lo0: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: null }],
      utun0: [{ address: "fddd::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", mac: "00:00:00:00:00:00", internal: false, cidr: null }]
    });
    expect(hasPhysicalIfaceAddress()).toBe(false);
    expect(computeNetworkLinkOnline()).toBe(false);
  });

  it("returns offline when Chromium net.isOnline is false", () => {
    isOnline.mockReturnValue(false);
    networkInterfacesMock.mockReturnValue({
      en0: [{ address: "192.168.1.10", netmask: "255.255.255.0", family: "IPv4", mac: "aa:bb:cc:dd:ee:ff", internal: false, cidr: null }]
    });
    expect(computeNetworkLinkOnline()).toBe(false);
  });
});
