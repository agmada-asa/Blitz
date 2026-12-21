/** Finds the address a phone on the same network can open Blitz at. */

import { createSocket } from "node:dgram"
import { networkInterfaces } from "node:os"

/**
 * Returns the IPv4 address a phone on the same network can reach, or undefined
 * when no LAN is available.
 *
 * Prefers the interface carrying the default route, so virtual adapters
 * (VirtualBox, Hyper-V, WSL, VPNs) that are listed before Wi-Fi are not
 * chosen. Offline, falls back to the first external, non-link-local address.
 */
export async function findLanAddress() {
  const routed = await defaultRouteAddress()
  if (routed) return routed
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const address of interfaces ?? []) {
      if (
        address.family === "IPv4" &&
        !address.internal &&
        !address.address.startsWith("169.254.")
      )
        return address.address
    }
  }
}

/**
 * Asks the operating system which local address it would send internet
 * traffic from. Connecting a UDP socket only selects a route; no packet is
 * sent, so this works without contacting the address.
 * @returns {Promise<string | undefined>} The address, or undefined when there
 *   is no default route or it is not a usable IPv4 address.
 */
function defaultRouteAddress() {
  return new Promise((resolvePromise) => {
    const socket = createSocket("udp4")
    /** Closes the socket once and reports the outcome. */
    const finish = (address) => {
      socket.close()
      resolvePromise(address)
    }
    socket.once("error", () => finish(undefined))
    // Offline, the failure arrives here rather than as an `error` event, and
    // the socket may not be bound, so `address()` could throw.
    socket.connect(53, "8.8.8.8", (error) => {
      if (error) return finish(undefined)
      try {
        const { address } = socket.address()
        const usable = address && address !== "0.0.0.0" && !address.startsWith("169.254.")
        finish(usable ? address : undefined)
      } catch {
        finish(undefined)
      }
    })
  })
}
